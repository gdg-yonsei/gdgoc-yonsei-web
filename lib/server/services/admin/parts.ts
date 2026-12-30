import 'server-only'

import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import { db } from '@/db'
import {
  guard,
  inList,
  insertAll,
  isGuardFailure,
  runBatch,
  type Statement,
} from '@/db/batch'
import { parts } from '@/db/schema/parts'
import { users } from '@/db/schema/users'
import { usersToParts } from '@/db/schema/users-to-parts'
import { savedVersionKey } from '@/lib/admin/form-version'
import { invalidatePartPublicCache } from '@/lib/server/cache'
import { getPart } from '@/lib/server/fetcher/admin/get-part'
import {
  getParts,
  type AdminPartListItem,
} from '@/lib/server/fetcher/admin/get-parts'
import { uniqueStrings } from '@/lib/server/cache/utils'
import { logger } from '@/lib/server/logger'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import {
  authorize,
  authorizeRole,
  belongsToGeneration,
  canNonLeadAddToPart,
  loadAccessibleGenerations,
} from '@/lib/server/services/admin/authorize'
import { authorizeAccess } from '@/lib/server/services/admin/authorize-access'
import { resolveRequestedGenerationScope } from '@/lib/server/services/admin/generation-scope'
import { toPublicUser } from '@/lib/server/services/admin/public-user'
import {
  fail,
  fromZodError,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import {
  getGenerationNameById,
  getGenerationNameForPartId,
} from '@/lib/server/services/admin/cache-context'
import { partValidation } from '@/lib/validations/part'
import { isLeadOrAbove } from '@/lib/server/permission/policy'

/** `version`은 수정할 때만 쓴다. 고치려는 사람이 본 파트의 `savedVersionKey(updatedAt)`이다. */
export type PartInput = z.input<typeof partValidation> & { version?: string }

const NOT_FOUND = 'Part not found'
const CHANGED_SINCE_READ =
  'This part changed after you opened it. Reload it and try again.'
const GENERATION_DENIED = 'You cannot manage parts of this generation.'

type PartMembership = {
  userId: string
  userType: 'Core' | 'Primary' | 'Secondary'
}

const MEMBER_NOT_APPROVED = 'Only approved members can be added to a part.'
const MEMBER_OUTSIDE_GENERATIONS =
  'You can only add members who share one of your generations or who do not belong to a generation yet. Ask a LEAD to add anyone else.'

function parsePartInput(input: unknown) {
  const parsed = partValidation.safeParse(input)
  return parsed.success ? ok(parsed.data) : fromZodError(parsed.error)
}

function buildMemberships(
  membersList: string[],
  doubleBoardMembersList: string[],
  preservedIds: ReadonlySet<string> = new Set()
): PartMembership[] {
  return [
    ...membersList
      .filter((member) => !preservedIds.has(member))
      .map((userId) => ({ userId, userType: 'Primary' as const })),
    ...doubleBoardMembersList
      .filter((member) => !preservedIds.has(member))
      .map((userId) => ({ userId, userType: 'Secondary' as const })),
  ]
}

/**
 * users_to_parts에 쓸 주 소속·겸임 행을 정한다. 소속을 쓰는 모든 경로가 이 함수를 거친다.
 * 소속은 연락처 공개와 CORE의 수정 범위를 정하므로(`sharesGenerationWith`), 요청자가 남을 자기
 * 파트에 넣어 스스로 그 권한을 얻지 못하게 새로 넣는 사람을 확인한다.
 * - 승인되지 않았거나(UNVERIFIED) 없는 계정은 누구도 넣을 수 없다.
 * - LEAD가 아니면 `canNonLeadAddToPart`를 통과한 멤버만 넣을 수 있다.
 * - 이미 이 파트에 있는 사람(`current`)은 다시 확인하지 않고 유지할 수 있다. Core 소속은 건드리지 않는다.
 */
async function approveMemberships(
  actor: Actor,
  membersList: string[],
  doubleBoardMembersList: string[],
  current: readonly { userId: string; userType: string | null }[] = []
): Promise<ServiceResult<PartMembership[]>> {
  const preservedIds = new Set(
    current
      .filter(
        (membership) =>
          membership.userType !== 'Primary' &&
          membership.userType !== 'Secondary'
      )
      .map((membership) => membership.userId)
  )
  const memberships = buildMemberships(
    membersList,
    doubleBoardMembersList,
    preservedIds
  )

  const currentIds = new Set(current.map((membership) => membership.userId))
  const addedIds = memberships
    .map((membership) => membership.userId)
    .filter((userId) => !currentIds.has(userId))
  if (addedIds.length === 0) return ok(memberships)

  const candidates = await db.query.users.findMany({
    where: inList(users.id, addedIds),
    columns: { id: true, role: true },
    with: {
      usersToParts: {
        columns: {},
        with: { part: { columns: { generationsId: true } } },
      },
    },
  })
  const approved = candidates.filter(
    (candidate) => candidate.role !== 'UNVERIFIED'
  )
  const approvedIds = new Set(approved.map((candidate) => candidate.id))
  if (addedIds.some((userId) => !approvedIds.has(userId))) {
    return fail('VALIDATION', MEMBER_NOT_APPROVED, {
      membersList: [MEMBER_NOT_APPROVED],
    })
  }

  if (!isLeadOrAbove(actor.role)) {
    const accessibleIds = new Set(
      (await loadAccessibleGenerations(actor)).map(
        (generation) => generation.id
      )
    )
    const allowed = approved.every((candidate) =>
      canNonLeadAddToPart(
        accessibleIds,
        candidate.usersToParts.map(({ part }) => part.generationsId)
      )
    )
    if (!allowed) return fail('FORBIDDEN', MEMBER_OUTSIDE_GENERATIONS)
  }

  return ok(memberships)
}

// users_to_parts insert는 여기서만 만든다. approveMemberships가 통과시킨 행만 넘긴다.
function membershipInserts(
  partId: number | SQL<number>,
  memberships: readonly PartMembership[]
): Statement[] {
  return insertAll(
    usersToParts,
    memberships.map((membership) => ({
      ...membership,
      partId: partId as number,
    }))
  )
}

export async function listParts(
  actor: Actor,
  { generation }: { generation?: number | 'all' | undefined } = {}
): Promise<ServiceResult<AdminPartListItem[]>> {
  const authorization = authorize(actor, 'get', 'partsPage')
  if (!authorization.ok) return authorization

  const resolved = await resolveRequestedGenerationScope(actor, generation)
  if (!resolved.ok) return resolved
  const scope = resolved.data
  if (!scope) return ok([])

  return ok(await getParts(scope))
}

async function loadPartDetail(partId: number) {
  const part = await getPart(partId)
  if (!part) return null

  const { usersToParts: memberships, generation, ...fields } = part
  return {
    ...fields,
    /** 구성원 목록을 바꿀 때 `updatePart`에 돌려준다. */
    version: savedVersionKey(fields.updatedAt),
    generationName: generation?.name ?? null,
    members: memberships.map((row) => ({
      ...toPublicUser(row.user),
      userType: row.userType,
    })),
  }
}

export type PartDetail = NonNullable<Awaited<ReturnType<typeof loadPartDetail>>>

/** 파트 상세. 접근할 수 없는 기수의 파트면 FORBIDDEN. */
export async function getPartDetail(
  actor: Actor,
  partId: number
): Promise<ServiceResult<PartDetail>> {
  const authorization = authorize(actor, 'get', 'partsPage')
  if (!authorization.ok) return authorization

  const detail = await loadPartDetail(partId)
  if (!detail) return fail('NOT_FOUND', NOT_FOUND)
  const access = await authorizeAccess(actor, 'get', 'parts', {
    generationId: detail.generationsId,
    generationDenied: 'You cannot view parts of this generation.',
  })
  if (!access.ok) return access
  return ok(detail)
}

/** 상세를 파트 입력 형태로 되돌린다(MCP 부분 수정 병합용). */
export function partToInput(detail: PartDetail): PartInput {
  return {
    name: detail.name,
    description: detail.description,
    displayOrder: detail.displayOrder,
    generationId: detail.generationsId ?? 0,
    version: detail.version,
    membersList: detail.members
      .filter((member) => member.userType === 'Primary')
      .map((member) => member.id),
    doubleBoardMembersList: detail.members
      .filter((member) => member.userType === 'Secondary')
      .map((member) => member.id),
  }
}

export async function createPart(
  actor: Actor,
  input: unknown
): Promise<ServiceResult<{ id: number }>> {
  const authorization = authorizeRole(actor, 'post', 'parts')
  if (!authorization.ok) return authorization

  const parsed = parsePartInput(input)
  if (!parsed.ok) return parsed

  const {
    name,
    description,
    generationId,
    displayOrder,
    membersList,
    doubleBoardMembersList,
  } = parsed.data

  const access = await authorizeAccess(actor, 'post', 'parts', {
    generationId,
    generationDenied: 'You cannot create parts in this generation.',
  })
  if (!access.ok) return access

  return withDbErrors('admin.parts.create', async () => {
    const memberships = await approveMemberships(
      actor,
      membersList,
      doubleBoardMembersList
    )
    if (!memberships.ok) return memberships

    const generation = await getGenerationNameById(generationId)

    // 파트 행과 구성원 소속은 함께 저장되거나 함께 실패해야 한다.
    // 새 ID는 batch 안에서만 알 수 있다. AUTOINCREMENT라 방금 넣은 행의 ID가 가장 크다.
    const [[createdPart]] = await db.batch([
      db
        .insert(parts)
        .values({
          name,
          description,
          generationsId: generationId,
          displayOrder: displayOrder ?? 10,
        })
        .returning({ id: parts.id }),
      ...membershipInserts(
        sql<number>`(select max(${parts.id}) from ${parts})`,
        memberships.data
      ),
    ])
    if (!createdPart) throw new Error('Failed to create part')

    invalidatePartPublicCache(generation?.name ? [generation.name] : [])

    return ok({ id: createdPart.id })
  })
}

// 기수는 바꿀 수 없다. 파트 수정은 Core 소속을 보존하고 주 소속·겸임만 교체한다.
// 구성원 목록을 통째로 바꾸므로, 요청자가 본 뒤에 파트가 바뀌었으면(`version`) 저장하지 않는다.
// 그러지 않으면 그 사이에 뺀 사람이 오래된 목록과 함께 다시 들어가 기수 접근 권한을 되찾는다.
export async function updatePart(
  actor: Actor,
  partId: number,
  input: unknown
): Promise<ServiceResult<{ id: number }>> {
  // 권한 없는 요청이 파트 ID의 존재 여부를 알아내지 못하도록 조회보다 먼저 확인한다.
  const authorization = authorizeRole(actor, 'put', 'parts')
  if (!authorization.ok) return authorization
  if (!Number.isInteger(partId)) return fail('NOT_FOUND', NOT_FOUND)

  const existingPart = await db.query.parts.findFirst({
    where: eq(parts.id, partId),
    columns: {
      generationsId: true,
    },
    with: { usersToParts: { columns: { userId: true, userType: true } } },
  })
  if (!existingPart) return fail('NOT_FOUND', NOT_FOUND)

  const access = await authorizeAccess(actor, 'put', 'parts', {
    generationId: existingPart.generationsId,
    generationDenied: GENERATION_DENIED,
  })
  if (!access.ok) return access

  const parsed = parsePartInput(input)
  if (!parsed.ok) return parsed

  const {
    name,
    description,
    generationId,
    displayOrder,
    membersList,
    doubleBoardMembersList,
  } = parsed.data

  const version = (input as { version?: unknown }).version

  if (existingPart.generationsId !== generationId) {
    return fail(
      'VALIDATION',
      'Part generation cannot be changed from this screen.'
    )
  }

  return withDbErrors(
    'admin.parts.update',
    async () => {
      const memberships = await approveMemberships(
        actor,
        membersList,
        doubleBoardMembersList,
        existingPart.usersToParts ?? []
      )
      if (!memberships.ok) return memberships

      const previousGenerationName = await getGenerationNameForPartId(partId)
      const nextGeneration = await getGenerationNameById(generationId)

      // `version`은 `savedVersionKey`가 만든 글자여야 한다. 다른 표기는 읽은 버전으로 보지 않는다.
      const readAt =
        version === savedVersionKey(null) ? null : Date.parse(String(version))
      if (
        readAt !== null &&
        (Number.isNaN(readAt) || savedVersionKey(new Date(readAt)) !== version)
      ) {
        return fail('CONFLICT', CHANGED_SINCE_READ)
      }

      const unchanged = sql`exists (
        select 1 from ${parts} where ${parts.id} = ${partId} and ${parts.updatedAt} is ${readAt}
      )`
      try {
        await runBatch([
          guard(unchanged),
          // 위의 권한 확인 뒤에 요청자가 이 기수에서 빠졌을 수 있다.
          ...(isLeadOrAbove(actor.role)
            ? []
            : [guard(belongsToGeneration(actor.userId, generationId))]),
          db
            .update(parts)
            .set({
              name,
              description: description,
              generationsId: generationId,
              ...(displayOrder === undefined ? {} : { displayOrder }),
              updatedAt: new Date(),
            })
            .where(eq(parts.id, partId)),
          db
            .delete(usersToParts)
            .where(
              and(
                eq(usersToParts.partId, partId),
                inArray(usersToParts.userType, ['Primary', 'Secondary'])
              )
            ),
          ...membershipInserts(partId, memberships.data),
        ])
      } catch (error) {
        if (!isGuardFailure(error)) throw error
        const [now] = await db
          .select({ updatedAt: parts.updatedAt })
          .from(parts)
          .where(eq(parts.id, partId))
        if (!now) return fail('NOT_FOUND', NOT_FOUND)
        return savedVersionKey(now.updatedAt) === version
          ? fail('FORBIDDEN', GENERATION_DENIED)
          : fail('CONFLICT', CHANGED_SINCE_READ)
      }

      invalidatePartPublicCache(
        uniqueStrings([previousGenerationName, nextGeneration?.name])
      )

      return ok({ id: partId })
    },
    {
      partId,
    }
  )
}

/** 파트를 지운다(LEAD 전용). */
export async function deletePart(
  actor: Actor,
  partId: number
): Promise<ServiceResult<{ id: number }>> {
  const authorization = authorizeRole(actor, 'delete', 'parts')
  if (!authorization.ok) return authorization
  if (!Number.isInteger(partId) || partId < 1) {
    return fail('NOT_FOUND', 'Data not found')
  }

  const existingPart = await db.query.parts.findFirst({
    where: eq(parts.id, partId),
    columns: { generationsId: true },
  })
  if (!existingPart) return fail('NOT_FOUND', 'Data not found')

  const access = await authorizeAccess(actor, 'delete', 'parts', {
    generationId: existingPart.generationsId,
    generationDenied: GENERATION_DENIED,
  })
  if (!access.ok) return access

  try {
    const previousPartGenerationName = await getGenerationNameForPartId(partId)

    await db.delete(parts).where(eq(parts.id, partId))
    invalidatePartPublicCache(
      previousPartGenerationName ? [previousPartGenerationName] : []
    )
  } catch (err) {
    logger.error('admin.delete-resource', err, {
      dataType: 'parts',
      dataId: partId,
    })
    return fail('INTERNAL', 'DB Delete Error')
  }

  return ok({ id: partId })
}
