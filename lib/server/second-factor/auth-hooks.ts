// Better Auth 엔드포인트에 거는 2차 인증 규칙. 앱의 서비스를 거치지 않는 경로라 여기서 막는다.
import 'server-only'

import { APIError, type getSessionFromCtx } from 'better-auth/api'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import {
  isSessionVerified,
  recordSecondFactor,
  secondFactorMethods,
} from '@/lib/server/second-factor'
import { purposes, SIGN_IN } from '@/lib/server/second-factor/purpose'
import { takeGrant } from '@/lib/server/second-factor/store'

type SessionInfo = Awaited<ReturnType<typeof getSessionFromCtx>>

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
  if (await awaitsSecondFactor(session)) {
    throw new APIError('FORBIDDEN', REQUIRED)
  }
}

/**
 * 최고관리자가 패스키를 더하거나 지울 때는 그 동작을 2차 인증으로 확인받아야 한다. 확인하지 않으면 소셜 로그인만
 * 훔친 사람이 자기 패스키를 등록해 2차 인증을 통과한다. 마지막 남은 수단은 지울 수 없다.
 */
export async function guardPasskeyChange(
  session: SessionInfo,
  change: { deleteId?: unknown }
): Promise<void> {
  if (!session || (await readUserRole(session.user.id)) !== 'SUPER_ADMIN') {
    return
  }
  const deleting = 'deleteId' in change
  if (deleting) {
    const { passkeys, totp } = await secondFactorMethods(session.user.id)
    if (passkeys <= 1 && !totp) {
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
  }
}
