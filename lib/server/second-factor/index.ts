// 최고관리자의 2차 인증 상태. 로그인 확인은 세션 행에 시각으로 남고, 동작 확인은 한 번 쓰는 확인(grant)으로 남는다.
// `auth.ts`가 이 모듈을 가져다 쓰므로 `@/auth`를 import하지 않는다.
import 'server-only'

import { and, eq, isNotNull, ne, sql, type SQL } from 'drizzle-orm'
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

/**
 * 2차 인증에 쓸 수 있는 수단이 있다는 조건. `without`은 지우려는 수단이다. 쓰기와 같은 batch나 문장에 넣으면 동시에
 * 다른 수단이 지워져도 하나는 남는다. 본인 확인을 한 적이 없는 패스키는 확인을 통과하지 못하므로 세지 않는다.
 */
export function holdsSecondFactor(
  userId: string,
  without: { passkeyId?: string; totp?: true } = {}
): SQL {
  const passkey = sql`exists (select 1 from ${passkeys} where ${and(
    eq(passkeys.userId, userId),
    isNotNull(passkeys.userVerifiedAt),
    without.passkeyId === undefined
      ? undefined
      : ne(passkeys.id, without.passkeyId)
  )})`
  return without.totp
    ? passkey
    : sql`(${passkey} or exists (select 1 from ${totpFactors} where ${eq(totpFactors.userId, userId)}))`
}

export async function hasSecondFactor(
  ...args: Parameters<typeof holdsSecondFactor>
): Promise<boolean> {
  const [found] = await db
    .select({ held: sql<number>`${holdsSecondFactor(...args)}` })
    .from(sql`(select 1)`)
  return Boolean(found?.held)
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
