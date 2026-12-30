// 프로필에서 자기 인증 앱을 등록하고 해제한다. 패스키는 Better Auth 경로로 등록하고 지우며 규칙은 auth-hooks.ts에 있다.
import 'server-only'

import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { passkeys } from '@/db/schema/authenticators'
import { totpFactors } from '@/db/schema/totp-factors'
import {
  hasSecondFactor,
  holdsSecondFactor,
  requireStepUp,
} from '@/lib/server/second-factor'
import { purposes } from '@/lib/server/second-factor/purpose'
import {
  beginTotpSetup,
  finishTotpSetup,
  removeTotp,
} from '@/lib/server/second-factor/totp'
import { authorize } from '@/lib/server/services/admin/authorize'
import { isRecentSignIn } from '@/lib/server/services/admin/email-change'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'

/** 등록한 수단의 이름과 날짜. 비밀키와 공개 키는 화면에 넘기지 않는다. */
export async function listSecondFactors(userId: string) {
  const [keys, [totp]] = await db.batch([
    db
      .select({
        id: passkeys.id,
        name: passkeys.name,
        createdAt: passkeys.createdAt,
        userVerifiedAt: passkeys.userVerifiedAt,
      })
      .from(passkeys)
      .where(eq(passkeys.userId, userId))
      .orderBy(passkeys.createdAt),
    db
      .select({ confirmedAt: totpFactors.confirmedAt })
      .from(totpFactors)
      .where(eq(totpFactors.userId, userId)),
  ])
  return {
    passkeys: keys.map(({ userVerifiedAt, ...key }) => ({
      ...key,
      /** 최고관리자의 2차 인증에 쓸 수 있는지. */
      usable: userVerifiedAt !== null,
    })),
    totpSince: totp?.confirmedAt ?? null,
  }
}

function authorizeOwnFactors(actor: Actor): ServiceResult<unknown> {
  return actor.via === 'web'
    ? authorize(actor, 'get', 'profilePage')
    : fail('FORBIDDEN', 'Sign-in methods can only be changed on the website.')
}

/**
 * 인증 앱 등록을 시작한다. 최고관리자는 지금 쓰는 수단으로 확인받고, 나머지는 최근에 로그인했어야 한다. 오래된 세션을
 * 훔친 사람이 자기 인증 앱을 걸어 두고 나중에 최고관리자의 2차 인증을 통과하지 못하게 한다.
 */
export async function startTotpSetup(
  actor: Actor,
  { email, signedInAt }: { email: string; signedInAt: Date }
): Promise<ServiceResult<{ secret: string; uri: string }>> {
  const authorization = authorizeOwnFactors(actor)
  if (!authorization.ok) return authorization
  if (actor.role !== 'SUPER_ADMIN' && !isRecentSignIn(signedInAt)) {
    return fail(
      'VALIDATION',
      'Sign out and sign in again before setting up an authenticator app.'
    )
  }
  const confirmed = await requireStepUp(actor, purposes.setTotp())
  if (!confirmed.ok) return confirmed
  return ok(await beginTotpSetup(actor.userId, email))
}

/** 첫 코드가 맞으면 등록하고 복구 코드를 돌려준다. 복구 코드는 이때 한 번만 보인다. */
export async function confirmTotpSetup(
  actor: Actor,
  code: string
): Promise<ServiceResult<{ recoveryCodes: string[] }>> {
  const authorization = authorizeOwnFactors(actor)
  if (!authorization.ok) return authorization
  const registered = await finishTotpSetup(actor.userId, code)
  return registered
    ? ok(registered)
    : fail('VALIDATION', 'The code is not correct or the setup has expired.')
}

export async function disableTotp(actor: Actor): Promise<ServiceResult<void>> {
  const authorization = authorizeOwnFactors(actor)
  if (!authorization.ok) return authorization
  if (actor.role !== 'SUPER_ADMIN') {
    await removeTotp(actor.userId)
    return ok(undefined)
  }
  const last = fail(
    'CONFLICT',
    'A super admin must keep at least one second factor. Register a passkey first.'
  )
  if (!(await hasSecondFactor(actor.userId, { totp: true }))) return last
  const confirmed = await requireStepUp(actor, purposes.removeTotp())
  if (!confirmed.ok) return confirmed
  const removed = await removeTotp(
    actor.userId,
    holdsSecondFactor(actor.userId, { totp: true })
  )
  return removed ? ok(undefined) : last
}
