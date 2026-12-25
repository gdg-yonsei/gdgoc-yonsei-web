import 'server-only'

import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { db } from '@/db'
import { projects } from '@/db/schema/projects'
import { usersToProjects } from '@/db/schema/users-to-projects'
import {
  insertRowsIfAny,
  replaceRelationRows,
  stripHtmlCharacters,
} from '@/lib/server/services/admin/shared'
import { findReferencedImageKeys } from '@/lib/server/storage/image-references'
import { deleteRemovedImages } from '@/lib/server/storage/r2'
import {
  IMAGES_CHANGED,
  UNACCEPTABLE_IMAGE,
  findUnacceptableImages,
  imagesChanged,
  storedImage,
} from '@/lib/server/services/admin/images/shared'
import { createMemoryRateLimiter } from '@/lib/server/analytics/collect/rate-limit'
import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import { invalidateProjectPublicCache } from '@/lib/server/cache'
import { getProject } from '@/lib/server/fetcher/admin/get-project'
import {
  getProjects,
  type AdminProjectListItem,
} from '@/lib/server/fetcher/admin/get-projects'
import { logger } from '@/lib/server/logger'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import { isUuid } from '@/lib/server/queries/public/uuid'
import { cleanupDeletedResource } from '@/lib/server/services/admin/deleted-resource-cleanup'
import { authorize, authorizeRole } from '@/lib/server/services/admin/authorize'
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
  getProjectCacheContext,
} from '@/lib/server/services/admin/cache-context'
import { syncProjectTags } from '@/lib/server/services/admin/project-tags'
import { projectValidation } from '@/lib/validations/project'

export type ProjectInput = z.input<typeof projectValidation>

const NOT_FOUND = 'Project not found'

/**
 * 사용자당 한 시간에 시도할 수 있는 프로젝트 생성·수정 수. 손으로 고치는 속도보다 훨씬 넉넉하다.
 * 공개 페이지는 프로젝트 전체를 읽으므로, 한 계정이 스크립트로 행과 태그를 끝없이 늘리지 못하게 한다.
 * 운영이 단일 인스턴스라 메모리로 충분하다.
 */
export const PROJECT_WRITES_PER_HOUR = 60
const projectWrites = createMemoryRateLimiter({
  limit: PROJECT_WRITES_PER_HOUR,
  windowMs: 60 * 60 * 1000,
})

// LEAD는 여러 프로젝트를 한꺼번에 정리할 수 있어야 하므로 제한하지 않는다.
function projectWriteLimit(actor: Actor): ServiceResult<void> {
  return actor.role === 'LEAD' || projectWrites.consume(actor.userId, 1)
    ? ok(undefined)
    : fail(
        'RATE_LIMITED',
        `Project write limit reached (${PROJECT_WRITES_PER_HOUR} per hour). Try again later.`
      )
}

function parseProjectInput(input: unknown) {
  const parsed = projectValidation.safeParse(input)
  return parsed.success ? ok(parsed.data) : fromZodError(parsed.error)
}

export async function listProjects(
  actor: Actor,
  { generation }: { generation?: number | 'all' | undefined } = {}
): Promise<ServiceResult<AdminProjectListItem[]>> {
  const authorization = authorize(actor, 'get', 'projectsPage')
  if (!authorization.ok) return authorization

  const resolved = await resolveRequestedGenerationScope(actor, generation)
  if (!resolved.ok) return resolved
  const scope = resolved.data
  if (!scope) return ok([])

  return ok(await getProjects(scope))
}

async function loadProjectDetail(projectId: string) {
  const project = await getProject(projectId)
  if (!project) return null

  const {
    usersToProjects: members,
    projectsToTags,
    generation,
    ...fields
  } = project
  return {
    ...fields,
    generationName: generation?.name ?? null,
    tags: projectsToTags.map((row) => row.tag.name),
    participants: members.map((row) => toPublicUser(row.user)),
  }
}

export type ProjectDetail = NonNullable<
  Awaited<ReturnType<typeof loadProjectDetail>>
>

export async function getProjectDetail(
  actor: Actor,
  projectId: string
): Promise<ServiceResult<ProjectDetail>> {
  const authorization = authorize(actor, 'get', 'projectsPage')
  if (!authorization.ok) return authorization

  const detail = await loadProjectDetail(projectId)
  return detail ? ok(detail) : fail('NOT_FOUND', NOT_FOUND)
}

/** 상세 조회 결과를 프로젝트 검증 스키마의 입력 형태로 되돌린다(부분 수정 병합용). */
export function projectToInput(detail: ProjectDetail): ProjectInput {
  return {
    name: detail.name,
    nameKo: detail.nameKo ?? '',
    description: detail.description,
    descriptionKo: detail.descriptionKo ?? '',
    content: detail.content,
    contentKo: detail.contentKo,
    mainImage: detail.mainImage,
    contentImages: detail.images,
    participants: detail.participants.map((participant) => participant.id),
    generationId: String(detail.generationId),
    repoUrl: detail.repoUrl,
    demoUrl: detail.demoUrl,
    tags: detail.tags,
  }
}

export async function createProject(
  actor: Actor,
  input: unknown
): Promise<ServiceResult<{ id: string }>> {
  const authorization = authorizeRole(actor, 'post', 'projects')
  if (!authorization.ok) return authorization

  const parsed = parseProjectInput(input)
  if (!parsed.ok) return parsed

  const {
    name,
    nameKo,
    description,
    descriptionKo,
    content,
    contentKo,
    participants,
    generationId,
    repoUrl,
    demoUrl,
    tags,
  } = parsed.data

  const access = await authorizeAccess(actor, 'post', 'projects', {
    generationId: Number(generationId),
    generationDenied: 'You cannot create projects in this generation.',
  })
  if (!access.ok) return access

  if (
    findUnacceptableImages(
      [parsed.data.mainImage, ...parsed.data.contentImages],
      [],
      'projects'
    ).length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      mainImage: [UNACCEPTABLE_IMAGE],
    })
  }

  const limit = projectWriteLimit(actor)
  if (!limit.ok) return limit

  const stored = await verifyUploadedImages(
    [parsed.data.mainImage, ...parsed.data.contentImages],
    [],
    'projects'
  )
  if (!stored.ok) return stored
  // 확인한 이미지는 새 키로 복사됐다. 제출한 URL이 아니라 복사본의 URL을 저장한다.
  const mainImage = storedImage(stored.data, parsed.data.mainImage)
  const contentImages = parsed.data.contentImages.map((image) =>
    storedImage(stored.data, image)
  )

  let projectId = ''
  return withDbErrors('admin.projects.create', async () => {
    const nextGeneration = await getGenerationNameById(Number(generationId))

    // 프로젝트 행, 참가자, 태그는 함께 저장되거나 함께 실패해야 한다.
    const createdProject = await db.transaction(async (tx) => {
      const created = (
        await tx
          .insert(projects)
          .values({
            name,
            nameKo,
            description,
            descriptionKo,
            authorId: actor.userId,
            generationId: Number(generationId),
            images: contentImages,
            mainImage,
            content: stripHtmlCharacters(content),
            contentKo: stripHtmlCharacters(contentKo),
            repoUrl,
            demoUrl,
          })
          .returning({ id: projects.id })
      )[0]
      if (!created) return undefined

      await insertRowsIfAny(
        participants.map((participant) => ({
          projectId: created.id,
          userId: participant,
        })),
        (rows) => tx.insert(usersToProjects).values(rows)
      )
      await syncProjectTags(created.id, tags, tx)
      return created
    })

    if (!createdProject) {
      return fail('INTERNAL', 'Failed to create project')
    }

    projectId = createdProject.id

    invalidateProjectPublicCache({
      projectId,
      nextGenerationName: nextGeneration?.name,
    })

    return ok({ id: projectId })
  })
}

// 작성자는 기수와 무관하게 자기 프로젝트를 고친다. 커밋 뒤에 쓰지 않는 R2 이미지를 지운다.
export async function updateProject(
  actor: Actor,
  projectId: string,
  input: unknown
): Promise<ServiceResult<{ id: string }>> {
  if (!isUuid(projectId)) return fail('NOT_FOUND', NOT_FOUND)
  // 권한 없는 요청이 프로젝트 ID의 존재 여부를 알아내지 못하도록 조회보다 먼저 확인한다.
  const gate = authorizeRole(actor, 'put', 'projects')
  if (!gate.ok) return gate

  const existingProject = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
    columns: {
      authorId: true,
      generationId: true,
      mainImage: true,
      images: true,
    },
  })
  if (!existingProject) return fail('NOT_FOUND', NOT_FOUND)

  // 소유자는 프로젝트 행의 authorId다(projectId가 아니다). 작성자가 아니면 소속 기수여야 한다.
  const authorization = await authorizeAccess(actor, 'put', 'projects', {
    ownerId: existingProject.authorId,
    generationId: existingProject.generationId,
    generationDenied: 'You cannot manage projects of this generation.',
  })
  if (!authorization.ok) return authorization

  const parsed = parseProjectInput(input)
  if (!parsed.ok) return parsed

  const {
    name,
    nameKo,
    description,
    descriptionKo,
    content,
    contentKo,
    participants,
    generationId,
    repoUrl,
    demoUrl,
    tags,
  } = parsed.data

  if (existingProject.generationId !== Number(generationId)) {
    return fail(
      'VALIDATION',
      'Project generation cannot be changed from this screen.'
    )
  }
  // 이미 이 프로젝트에 있던 이미지는 유지할 수 있고, 새 이미지는 우리 업로드 URL이어야 한다.
  if (
    findUnacceptableImages(
      [parsed.data.mainImage, ...parsed.data.contentImages],
      [existingProject.mainImage, ...(existingProject.images ?? [])],
      'projects'
    ).length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      mainImage: [UNACCEPTABLE_IMAGE],
    })
  }

  const limit = projectWriteLimit(actor)
  if (!limit.ok) return limit

  const stored = await verifyUploadedImages(
    [parsed.data.mainImage, ...parsed.data.contentImages],
    [existingProject.mainImage, ...(existingProject.images ?? [])],
    'projects'
  )
  if (!stored.ok) return stored
  // 새 이미지는 복사본의 URL을 저장한다. 아래 교체된 이미지 정리도 저장한 값으로 비교한다.
  const mainImage = storedImage(stored.data, parsed.data.mainImage)
  const contentImages = parsed.data.contentImages.map((image) =>
    storedImage(stored.data, image)
  )

  return withDbErrors(
    'admin.projects.update',
    async () => {
      const previousProject = await getProjectCacheContext(projectId)

      const denied = await db.transaction(async (tx) => {
        const [current] = await tx
          .select({ images: projects.images, mainImage: projects.mainImage })
          .from(projects)
          .where(eq(projects.id, projectId))
          .for('update')
        if (!current) return fail('NOT_FOUND', NOT_FOUND)
        if (imagesChanged(existingProject, current)) {
          return fail('CONFLICT', IMAGES_CHANGED)
        }

        await tx
          .update(projects)
          .set({
            name,
            nameKo,
            description,
            descriptionKo,
            content: stripHtmlCharacters(content),
            contentKo: stripHtmlCharacters(contentKo),
            images: contentImages,
            mainImage,
            generationId: Number(generationId),
            repoUrl,
            demoUrl,
            updatedAt: new Date(),
          })
          .where(eq(projects.id, projectId))

        await replaceRelationRows({
          deleteRows: () =>
            tx
              .delete(usersToProjects)
              .where(eq(usersToProjects.projectId, projectId)),
          rows: participants.map((user) => ({
            projectId,
            userId: user,
          })),
          insertRows: (rows) => tx.insert(usersToProjects).values(rows),
        })
        await syncProjectTags(projectId, tags, tx)
        return null
      })
      if (denied) return denied

      // R2는 트랜잭션에 묶을 수 없으므로 커밋이 끝난 뒤 지운다. 실패해도 쓰지 않는
      // 이미지가 남을 뿐이라 수정은 성공으로 처리한다.
      await deleteRemovedImages({
        previousImages: existingProject.images,
        nextImages: contentImages,
        previousMainImage: existingProject.mainImage,
        nextMainImage: mainImage,
        prefix: 'projects',
        findReferencedKeys: findReferencedImageKeys,
      }).catch((error: unknown) =>
        logger.error('admin.projects.update.r2-cleanup', error, { projectId })
      )

      const nextGeneration = await getGenerationNameById(Number(generationId))

      invalidateProjectPublicCache({
        projectId,
        previousGenerationName: previousProject.generationName,
        nextGenerationName: nextGeneration?.name,
      })

      return ok({ id: projectId })
    },
    {
      projectId,
    }
  )
}

// 행 삭제를 먼저 커밋해 R2 실패로 이미지 없는 행이 남지 않게 한다. R2 실패는 고아 객체를 남긴다.
export async function deleteProject(
  actor: Actor,
  projectId: string
): Promise<ServiceResult<{ id: string }>> {
  const authorization = authorizeRole(actor, 'delete', 'projects')
  if (!authorization.ok) return authorization
  if (!isUuid(projectId)) return fail('NOT_FOUND', 'Data not found')

  const projectImageList = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
    columns: {
      images: true,
      mainImage: true,
      generationId: true,
    },
  })

  if (!projectImageList) {
    return fail('NOT_FOUND', 'Data not found')
  }

  const access = await authorizeAccess(actor, 'delete', 'projects', {
    generationId: projectImageList.generationId,
    generationDenied: 'You cannot manage projects of this generation.',
  })
  if (!access.ok) return access

  return withDbErrors(
    'admin.delete-resource',
    async () => {
      const projectCacheContext = await getProjectCacheContext(projectId)
      await db.delete(projects).where(eq(projects.id, projectId))
      await cleanupDeletedResource({
        dataType: 'projects',
        dataId: projectId,
        images: projectImageList.images,
        mainImage: projectImageList.mainImage,
        invalidateCache: () =>
          invalidateProjectPublicCache({
            projectId,
            previousGenerationName: projectCacheContext.generationName,
          }),
      })

      return ok({ id: projectId })
    },
    { dataType: 'projects', dataId: projectId },
    'DB Delete Error'
  )
}
