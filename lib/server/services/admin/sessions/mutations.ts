import 'server-only'

import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { parts } from '@/db/schema/parts'
import { sessions } from '@/db/schema/sessions'
import { userToSession } from '@/db/schema/user-to-session'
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
import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import { invalidateSessionPublicCache } from '@/lib/server/cache'
import { runAfterResponse } from '@/lib/server/after-response'
import { logger } from '@/lib/server/logger'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import { isUuid } from '@/lib/server/queries/public/uuid'
import { cleanupDeletedResource } from '@/lib/server/services/admin/deleted-resource-cleanup'
import { authorizeRole } from '@/lib/server/services/admin/authorize'
import { authorizeAccess } from '@/lib/server/services/admin/authorize-access'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import {
  getGenerationNameForPartId,
  getSessionCacheContext,
} from '@/lib/server/services/admin/cache-context'
import { sessionWallClockNow } from '@/lib/format/datetime'
import {
  NOT_FOUND,
  parseSessionInput,
} from '@/lib/server/services/admin/sessions/shared'
import { sendNewSessionEmails } from '@/lib/server/services/admin/sessions/notifications'

// 웹 폼의 expectedGenerationId와 파트의 기수가 같아야 한다. 세션·참가자는 함께 커밋한다.
// 내부 신청이 열린 미래 세션은 응답 뒤에 같은 기수 멤버에게 안내 메일을 보낸다.
export async function createSession(
  actor: Actor,
  input: unknown,
  options: {
    expectedGenerationId?: number
  } = {}
): Promise<ServiceResult<{ id: string }>> {
  const authorization = authorizeRole(actor, 'post', 'sessions')
  if (!authorization.ok) return authorization

  const parsed = parseSessionInput(input)
  if (!parsed.ok) return parsed

  const {
    name,
    nameKo,
    description,
    descriptionKo,
    startAt,
    endAt,
    location,
    locationKo,
    maxCapacity,
    internalOpen,
    publicOpen,
    partId,
    participantId,
    type,
    category,
    displayOnWebsite,
  } = parsed.data

  if (
    findUnacceptableImages(
      [parsed.data.mainImage, ...parsed.data.contentImages],
      [],
      'sessions'
    ).length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      mainImage: [UNACCEPTABLE_IMAGE],
    })
  }
  const stored = await verifyUploadedImages(
    [parsed.data.mainImage, ...parsed.data.contentImages],
    [],
    'sessions'
  )
  if (!stored.ok) return stored
  // 확인한 이미지는 새 키로 복사됐다. 제출한 URL이 아니라 복사본의 URL을 저장한다.
  const mainImage = storedImage(stored.data, parsed.data.mainImage)
  const contentImages = parsed.data.contentImages.map((image) =>
    storedImage(stored.data, image)
  )

  const created = await withDbErrors('admin.sessions.create', async () => {
    const [selectedPart, nextGenerationName] = await Promise.all([
      db.query.parts.findFirst({
        where: eq(parts.id, Number(partId)),
        columns: {
          generationsId: true,
          name: true,
        },
      }),
      getGenerationNameForPartId(Number(partId)),
    ])

    if (
      selectedPart?.generationsId &&
      options.expectedGenerationId !== undefined &&
      selectedPart.generationsId !== options.expectedGenerationId
    ) {
      return fail(
        'VALIDATION',
        'The selected part does not belong to the current generation scope.'
      )
    }

    const outOfScope =
      'The selected part does not belong to the current generation scope.'
    if (!selectedPart?.generationsId) return fail('FORBIDDEN', outOfScope)
    const access = await authorizeAccess(actor, 'post', 'sessions', {
      generationId: selectedPart.generationsId,
      generationDenied: outOfScope,
    })
    if (!access.ok) return access

    // 세션 행과 참가자 목록은 함께 저장되거나 함께 실패해야 한다.
    const createdSession = await db.transaction(async (tx) => {
      const created = (
        await tx
          .insert(sessions)
          .values({
            name,
            nameKo,
            description: stripHtmlCharacters(description),
            descriptionKo: stripHtmlCharacters(descriptionKo),
            authorId: actor.userId,
            images: contentImages,
            // mainImage 는 nullable 이지만 컬럼은 NOT NULL 이므로,
            // 값이 없으면 넘기지 않고 컬럼 기본값을 그대로 쓴다.
            ...(mainImage ? { mainImage } : {}),
            startAt,
            endAt,
            location,
            locationKo,
            maxCapacity,
            internalOpen,
            publicOpen,
            partId: Number(partId),
            displayOnWebsite,
            type,
            category,
          })
          .returning({ id: sessions.id })
      )[0]
      if (!created) {
        throw new Error('Failed to create session')
      }

      await insertRowsIfAny(
        participantId.map((id) => ({
          userId: id,
          sessionId: created.id,
        })),
        (rows) => tx.insert(userToSession).values(rows)
      )
      return created
    })

    invalidateSessionPublicCache({
      sessionId: createdSession.id,
      nextGenerationName,
    })
    return ok(createdSession.id)
  })
  if (!created.ok) return created
  const sessionId = created.data

  // endAt 은 Seoul 벽시계를 UTC 라벨로 저장한 값이다.
  if (internalOpen && endAt > sessionWallClockNow()) {
    // 세션은 이미 만들어졌으므로 메일은 응답 뒤에 보낸다. 메일 실패를 생성 실패로
    // 처리하면 호출자가 재시도해 세션이 중복되므로 로그만 남긴다.
    runAfterResponse(
      'admin.sessions.create.email',
      () =>
        sendNewSessionEmails({
          sessionId,
          partId: Number(partId),
          participantId,
          name,
          locationKo,
          startAt,
          endAt,
          maxCapacity,
        }),
      { sessionId }
    )
  }

  return ok({ id: sessionId })
}

// 기수는 바꿀 수 없다. 작성자는 소속 기수와 무관하게 자기 세션을 고친다.
// DB 커밋 뒤에 쓰지 않는 R2 이미지를 지운다.
export async function updateSession(
  actor: Actor,
  sessionId: string,
  input: unknown
): Promise<ServiceResult<{ id: string }>> {
  if (!isUuid(sessionId)) return fail('NOT_FOUND', NOT_FOUND)
  // 권한 없는 요청이 세션 ID의 존재 여부를 알아내지 못하도록 조회보다 먼저 확인한다.
  const gate = authorizeRole(actor, 'put', 'sessions')
  if (!gate.ok) return gate

  const existingSession = await db.query.sessions.findFirst({
    where: eq(sessions.id, sessionId),
    columns: { id: true, authorId: true, mainImage: true, images: true },
    with: { part: { columns: { generationsId: true } } },
  })
  if (!existingSession) return fail('NOT_FOUND', NOT_FOUND)

  // 소유자는 세션 작성자다(sessionId가 아니다). 작성자는 자기 세션을 기수와 무관하게
  // 고칠 수 있고(프로젝트와 같은 규칙), 그 외에는 소속 기수의 세션만 고친다.
  const authorization = await authorizeAccess(actor, 'put', 'sessions', {
    ownerId: existingSession.authorId,
    generationId: existingSession.part?.generationsId,
    generationDenied: 'You cannot manage sessions of this generation.',
  })
  if (!authorization.ok) return authorization

  const parsed = parseSessionInput(input)
  if (!parsed.ok) return parsed

  const {
    name,
    nameKo,
    description,
    descriptionKo,
    startAt,
    endAt,
    internalOpen,
    publicOpen,
    location,
    locationKo,
    maxCapacity,
    partId,
    participantId,
    type,
    category,
    displayOnWebsite,
  } = parsed.data

  // 이미 이 세션에 있던 이미지는 유지할 수 있고, 새 이미지는 우리 업로드 URL이어야 한다.
  if (
    findUnacceptableImages(
      [parsed.data.mainImage, ...parsed.data.contentImages],
      [existingSession.mainImage, ...(existingSession.images ?? [])],
      'sessions'
    ).length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      mainImage: [UNACCEPTABLE_IMAGE],
    })
  }
  const stored = await verifyUploadedImages(
    [parsed.data.mainImage, ...parsed.data.contentImages],
    [existingSession.mainImage, ...(existingSession.images ?? [])],
    'sessions'
  )
  if (!stored.ok) return stored
  // 새 이미지는 복사본의 URL을 저장한다. 아래 교체된 이미지 정리도 저장한 값으로 비교한다.
  const mainImage = storedImage(stored.data, parsed.data.mainImage)
  const contentImages = parsed.data.contentImages.map((image) =>
    storedImage(stored.data, image)
  )

  return withDbErrors(
    'admin.sessions.update',
    async () => {
      const [previousSession, selectedPart] = await Promise.all([
        getSessionCacheContext(sessionId),
        db.query.parts.findFirst({
          where: eq(parts.id, Number(partId)),
          columns: {
            generationsId: true,
          },
        }),
      ])

      if (
        !existingSession.part?.generationsId ||
        existingSession.part.generationsId !== selectedPart?.generationsId
      ) {
        return fail(
          'VALIDATION',
          'Session generation cannot be changed from this screen.'
        )
      }

      const denied = await db.transaction(async (tx) => {
        const [current] = await tx
          .select({ images: sessions.images, mainImage: sessions.mainImage })
          .from(sessions)
          .where(eq(sessions.id, sessionId))
          .for('update')
        if (!current) return fail('NOT_FOUND', NOT_FOUND)
        if (imagesChanged(existingSession, current)) {
          return fail('CONFLICT', IMAGES_CHANGED)
        }

        await tx
          .update(sessions)
          .set({
            name,
            nameKo,
            description: stripHtmlCharacters(description),
            descriptionKo: stripHtmlCharacters(descriptionKo),
            images: contentImages,
            // mainImage 는 nullable 이지만 컬럼은 NOT NULL 이므로,
            // 값이 없으면 넘기지 않고 기존 값을 유지한다.
            ...(mainImage ? { mainImage } : {}),
            updatedAt: new Date(),
            location,
            locationKo,
            maxCapacity,
            internalOpen,
            publicOpen,
            partId: Number(partId),
            startAt,
            endAt,
            type,
            category,
            displayOnWebsite,
          })
          .where(eq(sessions.id, sessionId))

        await replaceRelationRows({
          deleteRows: () =>
            tx
              .delete(userToSession)
              .where(eq(userToSession.sessionId, sessionId)),
          rows: participantId.map((participant) => ({
            userId: participant,
            sessionId,
          })),
          insertRows: (rows) => tx.insert(userToSession).values(rows),
        })
        return null
      })
      if (denied) return denied

      // R2는 트랜잭션에 묶을 수 없으므로 커밋이 끝난 뒤 지운다. 실패해도 쓰지 않는
      // 이미지가 남을 뿐이라 수정은 성공으로 처리한다.
      await deleteRemovedImages({
        previousImages: existingSession.images,
        nextImages: contentImages,
        previousMainImage: existingSession.mainImage,
        nextMainImage: mainImage,
        prefix: 'sessions',
        findReferencedKeys: findReferencedImageKeys,
      }).catch((error: unknown) =>
        logger.error('admin.sessions.update.r2-cleanup', error, { sessionId })
      )

      const nextGenerationName = await getGenerationNameForPartId(
        Number(partId)
      )

      invalidateSessionPublicCache({
        sessionId,
        previousGenerationName: previousSession.generationName,
        nextGenerationName,
      })
      return ok({ id: sessionId })
    },
    { sessionId }
  )
}

/** 세션을 지운다. 행을 먼저 지우고, 커밋 뒤에 R2 이미지를 지운다. */
export async function deleteSession(
  actor: Actor,
  sessionId: string
): Promise<ServiceResult<{ id: string }>> {
  const authorization = authorizeRole(actor, 'delete', 'sessions')
  if (!authorization.ok) return authorization
  if (!isUuid(sessionId)) return fail('NOT_FOUND', 'Data not found')

  const sessionImageList = await db.query.sessions.findFirst({
    where: eq(sessions.id, sessionId),
    columns: {
      images: true,
      mainImage: true,
    },
    with: { part: { columns: { generationsId: true } } },
  })

  if (!sessionImageList) {
    return fail('NOT_FOUND', 'Data not found')
  }

  const access = await authorizeAccess(actor, 'delete', 'sessions', {
    generationId: sessionImageList.part?.generationsId,
    generationDenied: 'You cannot manage sessions of this generation.',
  })
  if (!access.ok) return access

  return withDbErrors(
    'admin.delete-resource',
    async () => {
      const sessionCacheContext = await getSessionCacheContext(sessionId)
      await db.delete(sessions).where(eq(sessions.id, sessionId))
      await cleanupDeletedResource({
        dataType: 'sessions',
        dataId: sessionId,
        images: sessionImageList.images,
        mainImage: sessionImageList.mainImage,
        invalidateCache: () =>
          invalidateSessionPublicCache({
            sessionId,
            previousGenerationName: sessionCacheContext.generationName,
          }),
      })

      return ok({ id: sessionId })
    },
    { dataType: 'sessions', dataId: sessionId },
    'DB Delete Error'
  )
}
