// 최고관리자의 2차 인증 상태. 로그인 확인은 세션 행에 시각으로 남고, 동작 확인은 한 번 쓰는 확인(grant)으로 남는다.
// `auth.ts`가 이 모듈을 가져다 쓰므로 `@/auth`를 import하지 않는다.
import 'server-only'

import { and, count, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/db'
import { authSessions } from '@/db/schema/auth-sessions'
import { passkeys } from '@/db/schema/authenticators'
import { totpFactors } from '@/db/schema/totp-factors'
import { SIGN_IN } from '@/lib/server/second-factor/purpose'
import { saveGrant, takeGrant } from '@/lib/server/second-factor/store'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'

export type LoginSession = { id: string; userId: string }

/** 등록한 수단. 설정을 마치지 않은 인증 앱은 `totp_factor`에 없어 세지 않는다. */
export async function secondFactorMethods(
  userId: string
): Promise<{ passkeys: number; totp: boolean }> {
  const [[registered], confirmed] = await db.batch([
    db
      .select({ passkeys: count() })
      .from(passkeys)
      .where(eq(passkeys.userId, userId)),
    db
      .select({ userId: totpFactors.userId })
      .from(totpFactors)
      .where(eq(totpFactors.userId, userId)),
  ])
  return { passkeys: registered!.passkeys, totp: confirmed.length > 0 }
}

export async function hasSecondFactor(userId: string): Promise<boolean> {
  const methods = await secondFactorMethods(userId)
  return methods.passkeys > 0 || methods.totp
}

/** 이 로그인에서 2차 인증을 마쳤는지. 모르는 세션은 마치지 않은 것으로 본다. */
export async function isSessionVerified(sessionId: string): Promise<boolean> {
  const [verified] = await db
    .select({ id: authSessions.id })
    .from(authSessions)
    .where(
      and(
        eq(authSessions.id, sessionId),
        isNotNull(authSessions.secondFactorAt)
      )
    )
  return verified !== undefined
}

/** 패스키나 코드를 확인한 뒤에 부른다. 로그인 확인은 세션에, 나머지는 그 목적에만 쓰는 확인으로 남긴다. */
export async function recordSecondFactor(
  session: LoginSession,
  purpose: string
): Promise<void> {
  if (purpose !== SIGN_IN) return saveGrant(session.id, purpose)
  await db
    .update(authSessions)
    .set({ secondFactorAt: new Date() })
    .where(
      and(
        eq(authSessions.id, session.id),
        eq(authSessions.userId, session.userId)
      )
    )
}

/**
 * 최고관리자의 위험한 동작 앞에서 부른다. 이 세션이 이 목적으로 받은 확인을 쓰고, 없으면 무엇을 확인해야 하는지
 * 돌려준다. 확인은 여기서 사라지므로, 동작을 거절할 수 있는 다른 규칙을 먼저 본 뒤에 부른다.
 */
export async function requireStepUp(
  actor: Actor,
  purpose: string
): Promise<ServiceResult<void>> {
  if (actor.role !== 'SUPER_ADMIN') return ok(undefined)
  if (actor.via !== 'web' || !actor.sessionId) {
    return fail('FORBIDDEN', 'This action must be confirmed on the website.')
  }
  if (await takeGrant(actor.sessionId, purpose)) return ok(undefined)
  return {
    ...fail(
      'SECOND_FACTOR_REQUIRED',
      'Confirm this action with a passkey or an authenticator code.'
    ),
    purpose,
  }
}
