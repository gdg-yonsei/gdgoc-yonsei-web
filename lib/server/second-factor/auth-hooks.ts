// Better Auth 엔드포인트에 거는 2차 인증 규칙. 앱의 서비스를 거치지 않는 경로라 여기서 막는다.
import 'server-only'

import { APIError, type getSessionFromCtx } from 'better-auth/api'
import { and, eq } from 'drizzle-orm'
import { db } from '@/db'
import { passkeys } from '@/db/schema/authenticators'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import {
  hasSecondFactor,
  isSessionVerified,
  recordSecondFactor,
} from '@/lib/server/second-factor'
import { purposes, SIGN_IN } from '@/lib/server/second-factor/purpose'
import { takeGrant } from '@/lib/server/second-factor/store'

type SessionInfo = Awaited<ReturnType<typeof getSessionFromCtx>>

/**
 * 막아야 하는 경로에서 세션을 읽는다. Better Auth는 DB 오류도 "로그인하지 않음"(`null`)으로 돌려주고 엔드포인트는 세션을
 * 다시 읽는다. 여기서 `null`을 통과시키면 조회가 한 번 실패한 사이 확인 없이 실행되므로 거절한다.
 */
function requireSession(session: SessionInfo): NonNullable<SessionInfo> {
  if (!session) throw new APIError('UNAUTHORIZED')
  return session
}

const REQUIRED = {
  code: 'SECOND_FACTOR_REQUIRED',
  message: 'Confirm this with your second factor first.',
}

/** 최고관리자인데 이 로그인에서 2차 인증을 마치지 않았는지. */
export async function awaitsSecondFactor(
  session: SessionInfo
): Promise<boolean> {
  return (
    session !== null &&
    (await readUserRole(session.user.id)) === 'SUPER_ADMIN' &&
    !(await isSessionVerified(session.session.id))
  )
}

/** MCP 연결 동의는 토큰을 내주는 일이라, 2차 인증 전의 최고관리자에게는 받지 않는다. */
export async function guardConsent(session: SessionInfo): Promise<void> {
  if (await awaitsSecondFactor(requireSession(session))) {
    throw new APIError('FORBIDDEN', REQUIRED)
  }
}

/**
 * 최고관리자가 패스키를 더하거나 지울 때는 그 동작을 2차 인증으로 확인받아야 한다. 확인하지 않으면 소셜 로그인만
 * 훔친 사람이 자기 패스키를 등록해 2차 인증을 통과한다. 마지막 남은 수단은 지울 수 없다.
 */
export async function guardPasskeyChange(
  found: SessionInfo,
  change: { deleteId?: unknown }
): Promise<void> {
  const session = requireSession(found)
  if ((await readUserRole(session.user.id)) !== 'SUPER_ADMIN') return
  const deleting = 'deleteId' in change
  if (deleting) {
    const passkeyId = String(change.deleteId)
    if (!(await hasSecondFactor(session.user.id, { passkeyId }))) {
      throw new APIError('CONFLICT', {
        code: 'LAST_SECOND_FACTOR',
        message: 'A super admin must keep at least one second factor.',
      })
    }
  }
  const purpose = deleting
    ? purposes.deletePasskey(String(change.deleteId))
    : purposes.addPasskey()
  if (
    !(await isSessionVerified(session.session.id)) ||
    !(await takeGrant(session.session.id, purpose))
  ) {
    throw new APIError('FORBIDDEN', REQUIRED)
  }
}

/** authenticatorData의 flags 바이트(32번째)에서 UV(본인 확인) 비트. */
function userWasVerified(response: unknown): boolean {
  const data = (response as { response?: { authenticatorData?: unknown } })
    ?.response?.authenticatorData
  if (typeof data !== 'string') return false
  return ((Buffer.from(data, 'base64url')[32] ?? 0) & 0x04) !== 0
}

/**
 * 패스키 로그인이 끝난 뒤 부른다. 기기가 지문·얼굴·PIN으로 본인을 확인했으면 그 로그인은 이미 두 가지(기기와 본인)를
 * 확인한 것이라 다시 묻지 않는다. 플러그인이 서명을 검증했으므로 서명된 flags를 믿을 수 있다.
 */
export async function recordPasskeySignIn(
  session: { id: string; userId: string } | undefined,
  response: unknown
): Promise<void> {
  if (session && userWasVerified(response)) {
    await recordSecondFactor(
      { id: session.id, userId: session.userId },
      SIGN_IN
    )
    await recordUserVerified(session.userId, response)
  }
}

/**
 * 패스키 등록이 끝난 뒤 부른다. 등록할 때 본인 확인을 했으면 그 패스키를 2차 인증 수단으로 센다. 등록 응답은 서명되지
 * 않지만, 거짓으로 적으면 자기 계정이 확인을 통과하지 못할 뿐이다.
 */
export async function recordPasskeyRegistration(
  session: SessionInfo,
  response: unknown
): Promise<void> {
  if (session && userWasVerified(response)) {
    await recordUserVerified(session.user.id, response)
  }
}

async function recordUserVerified(userId: string, response: unknown) {
  await db
    .update(passkeys)
    .set({ userVerifiedAt: new Date() })
    .where(
      and(
        eq(passkeys.userId, userId),
        eq(passkeys.credentialID, String((response as { id?: unknown }).id))
      )
    )
}
