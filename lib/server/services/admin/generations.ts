import 'server-only'

import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { invalidateGenerationPublicCache } from '@/lib/server/cache'
import { getGeneration } from '@/lib/server/fetcher/admin/get-generation'
import { getGenerations } from '@/lib/server/fetcher/admin/get-generations'
import { logger } from '@/lib/server/logger'
import { requireStepUp } from '@/lib/server/second-factor'
import { purposes } from '@/lib/server/second-factor/purpose'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import { cleanupDeletedResource } from '@/lib/server/services/admin/deleted-resource-cleanup'
import {
  authorize,
  loadAccessibleGenerations,
} from '@/lib/server/services/admin/authorize'
import { authorizeAccess } from '@/lib/server/services/admin/authorize-access'
import { toPublicUser } from '@/lib/server/services/admin/public-user'
import {
  fail,
  fromZodError,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { generationValidation } from '@/lib/validations/generation'

export type GenerationInput = z.input<typeof generationValidation>

const NOT_FOUND = 'Generation not found'

function parseGenerationInput(input: unknown) {
  const parsed = generationValidation.safeParse(input)
  return parsed.success ? ok(parsed.data) : fromZodError(parsed.error)
}

// 다른 도구가 generationId를 고르도록 기수 관리 권한 없이도 접근 가능한 기수 목록을 연다.
export async function listGenerations(
  actor: Actor
): Promise<ServiceResult<Awaited<ReturnType<typeof getGenerations>>>> {
  const authorization = authorize(actor, 'get', 'adminPage')
  if (!authorization.ok) return authorization

  const [accessible, rows] = await Promise.all([
    loadAccessibleGenerations(actor),
    getGenerations(),
  ])
  const accessibleIds = new Set(accessible.map((generation) => generation.id))
  return ok(rows.filter((row) => accessibleIds.has(row.id)))
}

async function loadGenerationDetail(generationId: number) {
  const generation = await getGeneration(generationId)
  if (!generation) return null

  const { parts, ...fields } = generation
  return {
    ...fields,
    parts: parts.map(({ usersToParts, ...part }) => ({
      ...part,
      members: usersToParts.map((row) => ({
        ...toPublicUser(row.user),
        userType: row.userType,
      })),
    })),
  }
}

export type GenerationDetail = NonNullable<
  Awaited<ReturnType<typeof loadGenerationDetail>>
>

/** 기수 상세. 접근할 수 없는 기수면 FORBIDDEN. */
export async function getGenerationDetail(
  actor: Actor,
  generationId: number
): Promise<ServiceResult<GenerationDetail>> {
  const authorization = authorize(actor, 'get', 'adminPage')
  if (!authorization.ok) return authorization

  const access = await authorizeAccess(actor, 'get', 'generations', {
    generationId,
    generationDenied: 'You cannot view this generation.',
  })
  if (!access.ok) return access

  const detail = await loadGenerationDetail(generationId)
  return detail ? ok(detail) : fail('NOT_FOUND', NOT_FOUND)
}

export function generationToInput(detail: GenerationDetail): GenerationInput {
  return {
    name: detail.name,
    startDate: detail.startDate,
    endDate: detail.endDate,
  }
}

export async function createGeneration(
  actor: Actor,
  input: unknown
): Promise<ServiceResult<{ id: number }>> {
  const authorization = authorize(actor, 'post', 'generations')
  if (!authorization.ok) return authorization

  const parsed = parseGenerationInput(input)
  if (!parsed.ok) return parsed

  return withDbErrors('admin.generations.create', async () => {
    const created = await db
      .insert(generations)
      .values({
        name: parsed.data.name,
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate,
      })
      .returning({
        id: generations.id,
      })

    invalidateGenerationPublicCache({
      nextGenerationName: parsed.data.name,
    })

    return ok({ id: created[0]?.id ?? 0 })
  })
}

/** 기수 이름·기간을 고친다. 이름이 바뀌면 이전·새 이름의 공개 캐시를 모두 지운다. */
export async function updateGeneration(
  actor: Actor,
  generationId: number,
  input: unknown
): Promise<ServiceResult<{ id: number }>> {
  const authorization = authorize(actor, 'put', 'generations')
  if (!authorization.ok) return authorization
  if (!Number.isInteger(generationId)) return fail('NOT_FOUND', NOT_FOUND)

  const parsed = parseGenerationInput(input)
  if (!parsed.ok) return parsed

  return withDbErrors(
    'admin.generations.update',
    async () => {
      const previousGeneration = await db.query.generations.findFirst({
        where: eq(generations.id, generationId),
        columns: {
          name: true,
        },
      })
      if (!previousGeneration) return fail('NOT_FOUND', NOT_FOUND)

      await db
        .update(generations)
        .set({
          name: parsed.data.name,
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          updatedAt: new Date(),
        })
        .where(eq(generations.id, generationId))

      invalidateGenerationPublicCache({
        previousGenerationName: previousGeneration.name,
        nextGenerationName: parsed.data.name,
      })

      return ok({ id: generationId })
    },
    {
      generationId,
    }
  )
}

/** 기수를 지운다. 파트·프로젝트도 DB 제약(cascade)으로 함께 지워진다. */
export async function deleteGeneration(
  actor: Actor,
  generationId: number
): Promise<ServiceResult<{ id: number }>> {
  const authorization = authorize(actor, 'delete', 'generations')
  if (!authorization.ok) return authorization
  if (!Number.isInteger(generationId) || generationId < 1) {
    return fail('NOT_FOUND', 'Data not found')
  }
  const confirmed = await requireStepUp(
    actor,
    purposes.deleteGeneration(generationId)
  )
  if (!confirmed.ok) return confirmed

  try {
    // 기수를 지우면 DB cascade가 프로젝트를 함께 지우고 파트가 사라져 세션의 파트가 비워진다.
    // 지운 뒤에는 어느 행이 이 기수에 속했는지 알 수 없으므로 정리에 필요한 값을 먼저 읽는다.
    const [previousGeneration, generationProjects, generationSessions] =
      await Promise.all([
        db.query.generations.findFirst({
          where: eq(generations.id, generationId),
          columns: {
            name: true,
          },
        }),
        db.query.projects.findMany({
          where: eq(projects.generationId, generationId),
          columns: { id: true, images: true, mainImage: true },
        }),
        db
          .select({ id: sessions.id })
          .from(sessions)
          .innerJoin(parts, eq(sessions.partId, parts.id))
          .where(eq(parts.generationsId, generationId)),
      ])

    await db.delete(generations).where(eq(generations.id, generationId))
    invalidateGenerationPublicCache({
      previousGenerationName: previousGeneration?.name,
      projectIds: generationProjects.map((project) => project.id),
      sessionIds: generationSessions.map((session) => session.id),
    })
    // 프로젝트를 하나씩 지울 때와 같이 R2 이미지를 정리한다. 세션 행은 남으므로 세션 이미지는 그대로 둔다.
    for (const project of generationProjects) {
      await cleanupDeletedResource({
        dataType: 'projects',
        dataId: project.id,
        images: project.images,
        mainImage: project.mainImage,
        // 캐시는 위에서 한 번에 만료했다.
        invalidateCache: () => {},
      })
    }
  } catch (err) {
    logger.error('admin.delete-resource', err, {
      dataType: 'generations',
      dataId: generationId,
    })
    return fail('INTERNAL', 'DB Delete Error')
  }

  return ok({ id: generationId })
}
