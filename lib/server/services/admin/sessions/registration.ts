// 동시 신청이 정원을 넘지 않도록 정원 확인과 등록을 한 문장으로 실행한다.
import 'server-only'

import { and, eq, gt, sql } from 'drizzle-orm'
import { db } from '@/db'
import { sessions } from '@/db/schema/sessions'
import { userToSession } from '@/db/schema/user-to-session'
import { runAfterResponse } from '@/lib/server/after-response'
import { createMemoryRateLimiter } from '@/lib/server/analytics/collect/rate-limit'
import { logger } from '@/lib/server/logger'
import { isUuid } from '@/lib/server/queries/public/uuid'
import {
  authorize,
  authorizeRole,
  hasScope,
} from '@/lib/server/services/admin/authorize'
import { authorizeAccess } from '@/lib/server/services/admin/authorize-access'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { sessionWallClockNow } from '@/lib/format/datetime'
import { sendNewParticipantEmail } from '@/lib/server/services/admin/sessions/notifications'
import { NOT_FOUND } from '@/lib/server/services/admin/sessions/shared'

// 신청을 취소하면 곧바로 다시 신청할 수 있다. 같은 사람이 같은 세션에 신청과 취소를 되풀이해
// 작성자 메일함을 채우지 못하도록, 작성자 알림은 사용자·세션 조합마다 하루에 한 번만 보낸다.
// 운영이 단일 인스턴스라 메모리로 충분하다.
const authorNotices = createMemoryRateLimiter({
  limit: 1,
  windowMs: 24 * 60 * 60 * 1000,
})

// 신청이 열려 있고 아직 끝나지 않은 세션이어야 한다.
export async function registerForSession(
  actor: Actor,
  sessionId: string
): Promise<ServiceResult<{ sessionId: string }>> {
  if (!isUuid(sessionId)) return fail('NOT_FOUND', NOT_FOUND)

  // 신청·취소는 쓰기다. 권한 매트릭스는 조회 권한으로 판단하므로 스코프를 따로 본다.
  if (!hasScope(actor, 'gyms:write')) {
    return fail('FORBIDDEN', 'The access token does not grant this operation.')
  }
  const authorization = authorize(actor, 'get', 'sessionsPage')
  if (!authorization.ok) return authorization

  const sessionData = await db.query.sessions.findFirst({
    where: eq(sessions.id, sessionId),
    with: {
      userToSession: true,
    },
  })

  if (!sessionData) return fail('NOT_FOUND', NOT_FOUND)

  // endAt 은 Seoul 벽시계를 UTC 라벨로 저장한 값이다.
  if (
    !(sessionData.internalOpen || sessionData.publicOpen) ||
    (sessionData.endAt !== null && sessionData.endAt <= sessionWallClockNow())
  ) {
    return fail('FORBIDDEN', 'This session is not open for registration.')
  }

  if (
    sessionData.userToSession.some(
      (participant) => participant.userId === actor.userId
    )
  ) {
    return fail('CONFLICT', 'Already registered')
  }

  // 정원 확인과 등록이 한 문장이라 동시 등록이 maxCapacity를 넘기지 못한다.
  try {
    const registered = await db
      .insert(userToSession)
      .select(
        db
          .select({
            userId: sql<string>`${actor.userId}`.as('user_id'),
            sessionId: sessions.id,
          })
          .from(sessions)
          .where(
            and(
              eq(sessions.id, sessionId),
              gt(
                sessions.maxCapacity,
                sql`(select count(*) from ${userToSession} where ${userToSession.sessionId} = ${sessions.id})`
              )
            )
          )
      )
      .returning({ userId: userToSession.userId })
    if (registered.length === 0) return fail('CONFLICT', 'Session is full')
  } catch (e) {
    logger.error('admin.sessions.register', e, {
      sessionId,
      userId: actor.userId,
    })
    return fail('INTERNAL', 'Registration failed')
  }

  // 알림 메일은 등록을 저장하고 응답을 보낸 다음에 보낸다. 메일이 늦거나 실패해도 등록은 그대로다.
  // 받는 사람(작성자의 주소와 현재 역할)은 보내기 직전에 알림 쪽에서 다시 읽는다.
  const authorId = sessionData.authorId
  if (authorId && authorNotices.consume(`${actor.userId}:${sessionId}`, 1)) {
    runAfterResponse(
      'admin.sessions.register.email',
      () =>
        sendNewParticipantEmail({
          authorId,
          participantId: actor.userId,
          session: sessionData,
        }),
      { sessionId, userId: actor.userId }
    )
  }

  return ok({ sessionId })
}

// 세션이 끝난 뒤에는 본인이 취소해 참가 이력을 지울 수 없다.
export async function unregisterFromSession(
  actor: Actor,
  sessionId: string
): Promise<ServiceResult<{ sessionId: string }>> {
  // 신청·취소는 쓰기다. 권한 매트릭스는 조회 권한으로 판단하므로 스코프를 따로 본다.
  if (!hasScope(actor, 'gyms:write')) {
    return fail('FORBIDDEN', 'The access token does not grant this operation.')
  }
  const authorization = authorize(actor, 'get', 'sessionsPage')
  if (!authorization.ok) return authorization
  if (!isUuid(sessionId)) return fail('NOT_FOUND', NOT_FOUND)

  const sessionData = await db.query.sessions.findFirst({
    where: eq(sessions.id, sessionId),
    columns: { endAt: true },
  })
  if (!sessionData) return fail('NOT_FOUND', NOT_FOUND)

  // endAt 은 Seoul 벽시계를 UTC 라벨로 저장한 값이다.
  if (
    sessionData.endAt !== null &&
    sessionData.endAt <= sessionWallClockNow()
  ) {
    // 권한 문제가 아니라 세션 상태 때문에 거절하는 것이므로 CONFLICT다.
    return fail('CONFLICT', 'The session has already ended.')
  }

  await db
    .delete(userToSession)
    .where(
      and(
        eq(userToSession.sessionId, sessionId),
        eq(userToSession.userId, actor.userId)
      )
    )

  return ok({ sessionId })
}

// 세션 작성자·코어 이상만 다른 참가자를 명단에서 제거할 수 있다.
export async function removeSessionParticipant(
  actor: Actor,
  sessionId: string,
  userId: string
): Promise<ServiceResult<{ sessionId: string; userId: string }>> {
  // users.id 는 Better Auth 가 발급하는 임의 문자열이라 UUID 가 아닐 수 있다.
  // 삭제는 (sessionId, userId) 복합키에 한정되므로 형식 검증은 sessionId 만 한다.
  if (!isUuid(sessionId) || !userId) return fail('NOT_FOUND', NOT_FOUND)
  // 권한 없는 요청이 세션 ID의 존재 여부를 알아내지 못하도록 조회보다 먼저 확인한다.
  const gate = authorizeRole(actor, 'put', 'sessions')
  if (!gate.ok) return gate

  const sessionData = await db.query.sessions.findFirst({
    where: eq(sessions.id, sessionId),
    columns: { authorId: true },
    with: { part: { columns: { generationsId: true } } },
  })
  if (!sessionData) return fail('NOT_FOUND', NOT_FOUND)

  // 세션 작성자이거나, 소속 기수의 세션을 수정할 수 있는 사람만 참가자를 제거한다.
  const authorization = await authorizeAccess(actor, 'put', 'sessions', {
    ownerId: sessionData.authorId,
    generationId: sessionData.part?.generationsId,
    generationDenied: 'You cannot manage sessions of this generation.',
  })
  if (!authorization.ok) return authorization

  await db
    .delete(userToSession)
    .where(
      and(
        eq(userToSession.sessionId, sessionId),
        eq(userToSession.userId, userId)
      )
    )

  return ok({ sessionId, userId })
}
