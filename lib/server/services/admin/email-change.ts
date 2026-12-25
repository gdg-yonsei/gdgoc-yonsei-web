// 본인이 바꾸려는 로그인 이메일은 새 주소로 보낸 링크를 로그인한 본인이 확인한 뒤에만 `users.email`에 쓴다.
// 요청 단계에서는 새 주소가 이미 가입돼 있는지 보지 않는다. 응답·DB·걸리는 시간이 같아야 주소의 가입 여부가
// 드러나지 않는다. 대기 중인 변경은 Better Auth와 같이 쓰는 `verification` 테이블에 사용자당 한 행으로 둔다.
// 만료된 행은 Better Auth가 식별자와 무관하게 주기적으로 지운다(`findVerificationValue`).
import 'server-only'

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, gt, sql } from 'drizzle-orm'
import { db } from '@/db'
import { guard, isGuardFailure, runBatch } from '@/db/batch'
import { users } from '@/db/schema/users'
import { verification } from '@/db/schema/verification-tokens'
import { runAfterResponse } from '@/lib/server/after-response'
import { createRateLimiter } from '@/lib/server/rate-limit'
import { invalidateMemberPublicCache } from '@/lib/server/cache'
import { sendEmails } from '@/lib/server/email'
import { logger } from '@/lib/server/logger'
import { authorize } from '@/lib/server/services/admin/authorize'
import { getGenerationNamesForUserId } from '@/lib/server/services/admin/cache-context'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'

const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000
/** 확인할 때 로그인한 지 이만큼 안이어야 한다. Better Auth가 패스키 등록에 요구하는 기본값(freshAge)과 같다. */
const RECENT_SIGN_IN_MS = 24 * 60 * 60 * 1000

// 확인 메일은 요청자가 고른 주소로 나간다. 남의 편지함을 채우지 못하게 한 사람이 하루 5번까지만 요청한다.
const requests = createRateLimiter('email-change', {
  limit: 5,
  windowMs: 24 * 60 * 60 * 1000,
})

export const EMAIL_CHANGE_RATE_LIMITED =
  'You have requested too many email changes. Try again tomorrow.'
// 틀린 토큰, 만료, 다른 사용자, 그사이 다른 계정이 쓴 주소를 구별해 알리지 않는다.
export const EMAIL_CHANGE_NOT_CONFIRMED =
  'This confirmation link is not valid or has expired.'

/** 32바이트 난수의 base64url 표기. */
const EMAIL_CHANGE_TOKEN = /^[A-Za-z0-9_-]{43}$/
const CONFIRM_PATH = '/auth/email-change'

// Better Auth가 쓰는 식별자(로그인 state, `reset-password:` 등)와 겹치지 않는 접두사다.
// 행의 id로도 써서 사용자당 한 행만 남긴다(새 요청이 예전 것을 덮어쓴다).
function pendingId(userId: string): string {
  return `email-change:${userId}`
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function readPending(value: string): { email: string; tokenHash: string } {
  return JSON.parse(value) as { email: string; tokenHash: string }
}

/** 한도를 한 번 쓴다. 다른 필드를 저장하기 전에 불러, 거절된 요청이 아무것도 남기지 않게 한다. */
export async function reserveEmailChangeRequest(
  userId: string
): Promise<ServiceResult<null>> {
  return (await requests.consume(userId, 1))
    ? ok(null)
    : fail('RATE_LIMITED', EMAIL_CHANGE_RATE_LIMITED)
}

/**
 * 새 주소를 대기 상태로 저장하고, 응답 뒤에 확인 메일을 보낸다. 이미 다른 계정이 쓰는 주소면 메일만
 * 보내지 않는다. 토큰은 메일에만 실리고 DB에는 해시만 남는다.
 */
export async function startEmailChange(
  userId: string,
  email: string
): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const id = pendingId(userId)
  const pending = {
    value: JSON.stringify({ email, tokenHash: hashToken(token) }),
    expiresAt: new Date(Date.now() + EMAIL_CHANGE_TTL_MS),
  }
  await db
    .insert(verification)
    .values({ id, identifier: id, ...pending })
    .onConflictDoUpdate({
      target: verification.id,
      set: { ...pending, updatedAt: new Date() },
    })

  runAfterResponse(
    'admin.email-change.send',
    async () => {
      // 예전 계정의 주소는 대문자가 섞여 있을 수 있다. 새 주소는 검증 스키마가 소문자로 맞춘 값이다.
      const [owner] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1)
      if (owner) return

      const [{ default: EmailChange }, { getSiteEnv }] = await Promise.all([
        import('@/emails/email-change'),
        import('@/lib/server/env'),
      ])
      await sendEmails([
        {
          to: email,
          subject: '[GDGoC Yonsei] 이메일 주소 변경 확인',
          react: EmailChange({
            confirmUrl: `${getSiteEnv().NEXT_PUBLIC_SITE_URL}${CONFIRM_PATH}?token=${token}`,
          }),
        },
      ])
    },
    { userId }
  )
}

/**
 * 대기 중인 변경을 지운다. LEAD가 주소를 직접 바꿀 때(먼저 보낸 링크가 새 주소를 덮어쓰지 못하게)와
 * 계정을 지울 때 부른다. `verification`에는 사용자로 가는 외래 키가 없다.
 */
export async function dropPendingEmailChange(userId: string): Promise<void> {
  await db.delete(verification).where(eq(verification.id, pendingId(userId)))
}

/**
 * 확인된 주소에는 같은 이메일의 소셜 계정이 자동으로 연결된다. 오래된 세션을 훔친 사람이 주소를 바꿔
 * 계정을 차지하지 못하게, 최근에 로그인한 세션에서만 확인을 받는다.
 */
export function isRecentSignIn(signedInAt: Date): boolean {
  return Date.now() - signedInAt.getTime() < RECENT_SIGN_IN_MS
}

/** 확인을 기다리는 새 주소. 없거나 만료됐으면 `null`. 프로필 화면의 안내에 쓴다. */
export async function getPendingEmailChange(
  userId: string
): Promise<string | null> {
  const [pending] = await db
    .select({ value: verification.value })
    .from(verification)
    .where(
      and(
        eq(verification.id, pendingId(userId)),
        gt(verification.expiresAt, new Date())
      )
    )
  return pending ? readPending(pending.value).email : null
}

/** 대기 행을 지우고 주소를 바꾼다. 대기 행이 없거나 만료됐거나 토큰이 맞지 않으면 `null`이다. */
async function applyPendingChange(
  userId: string,
  presentedHash: string
): Promise<{ previousEmail: string; email: string } | null> {
  const id = pendingId(userId)
  const [pending] = await db
    .select({ value: verification.value })
    .from(verification)
    .where(and(eq(verification.id, id), gt(verification.expiresAt, new Date())))
  if (!pending) return null
  const { email, tokenHash } = readPending(pending.value)
  const stored = Buffer.from(tokenHash)
  const presented = Buffer.from(presentedHash)
  if (
    stored.length !== presented.length ||
    !timingSafeEqual(stored, presented)
  ) {
    return null
  }

  const [previous] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
  if (!previous) return null
  try {
    await runBatch([
      // 같은 링크로 동시에 두 번 눌러도 읽은 그 행이 남아 있던 요청만 주소를 바꾼다. 그사이 LEAD가 주소를
      // 바꿨으면(대기 행을 먼저 지운다) 예전 링크가 새 주소를 덮어쓰지 못한다.
      guard(
        sql`exists (select 1 from ${verification} where ${verification.id} = ${id} and ${verification.value} = ${pending.value})
          and exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.email} = ${previous.email})`
      ),
      db.delete(verification).where(eq(verification.id, id)),
      // 그사이 다른 계정이 이 주소를 쓰면 유일 제약이 막고, batch 전체가 되돌려진다.
      db
        .update(users)
        .set({ email, emailVerified: true, updatedAt: new Date() })
        .where(eq(users.id, userId)),
    ])
  } catch (error) {
    if (isGuardFailure(error)) return null
    throw error
  }
  return { previousEmail: previous.email, email }
}

/**
 * 메일의 링크를 연 사람이 화면에서 확인 버튼을 눌렀을 때 부른다. 요청한 본인이 최근에 로그인한 웹
 * 세션이어야 하고, 토큰이 그 사람의 대기 행과 맞아야 한다. 실패는 이유와 무관하게 같은 답이다.
 */
export async function confirmEmailChange(
  actor: Actor,
  token: unknown,
  signedInAt: Date
): Promise<ServiceResult<{ id: string }>> {
  const refused = fail('VALIDATION', EMAIL_CHANGE_NOT_CONFIRMED)
  if (
    actor.via !== 'web' ||
    !isRecentSignIn(signedInAt) ||
    !authorize(actor, 'put', 'members', actor.userId).ok ||
    typeof token !== 'string' ||
    !EMAIL_CHANGE_TOKEN.test(token)
  ) {
    return refused
  }

  let change: { previousEmail: string; email: string } | null
  let generationNames: string[]
  try {
    // 캐시 무효화에 쓴다. 주소를 바꾼 뒤에 읽다 실패하면 반영된 변경이 실패로 보이므로 먼저 읽는다.
    generationNames = await getGenerationNamesForUserId(actor.userId)
    change = await applyPendingChange(actor.userId, hashToken(token))
    if (!change) return refused
  } catch (error) {
    logger.error('admin.email-change.confirm', error, { userId: actor.userId })
    return refused
  }

  // 확인된 주소에는 같은 이메일의 소셜 계정이 자동으로 연결된다. 세션을 훔친 사람이 주소를 바꿔 계정을
  // 차지하면 주인이 알 수 있게 예전 주소로 알린다. 확인 표시나 가입일과 무관하게 보내고, 발송이
  // 실패해도(로그만 남는다) 이미 반영된 변경은 그대로다.
  const { previousEmail, email } = change
  runAfterResponse(
    'admin.email-change.notify',
    async () => {
      const { default: EmailChanged } = await import('@/emails/email-changed')
      await sendEmails([
        {
          to: previousEmail,
          subject: '[GDGoC Yonsei] 로그인 이메일이 바뀌었습니다',
          react: EmailChanged({ maskedNewEmail: maskEmail(email) }),
        },
      ])
    },
    { userId: actor.userId }
  )

  // 공개 멤버 페이지에 이메일이 나온다.
  invalidateMemberPublicCache({ memberId: actor.userId, generationNames })
  return ok({ id: actor.userId })
}

// 예전 주소의 편지함을 보는 사람에게 새 주소를 다 알리지 않도록, 이름과 도메인의 첫 글자만 남긴다.
function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@')
  return `${local.slice(0, 1)}***@${domain.slice(0, 1)}***`
}

function wellFormedToken(value: unknown): string | null {
  return typeof value === 'string' && EMAIL_CHANGE_TOKEN.test(value)
    ? value
    : null
}

/** 확인 화면에 로그인 없이 온 사람을 보낼 로그인 주소. 토큰 모양이 아니면 실어 보내지 않는다. */
export function emailChangeSignInPath(token: unknown): string {
  const wellFormed = wellFormedToken(token)
  return wellFormed
    ? `/auth/sign-in?email_change=${wellFormed}`
    : '/auth/sign-in'
}

/** 로그인 화면이 받은 쿼리에서, 로그인 뒤 돌아갈 확인 화면 경로를 만든다. 다른 경로는 만들 수 없다. */
export function emailChangeReturnPath(
  params: Record<string, string | string[] | undefined>
): string | null {
  const token = wellFormedToken(params.email_change)
  return token ? `${CONFIRM_PATH}?token=${token}` : null
}
