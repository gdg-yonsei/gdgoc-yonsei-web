// 인증 앱 코드(TOTP)와 복구 코드. 코드는 짧아서 추측할 수 있으므로 비교하기 전에 시도 횟수부터 올린다. 읽고 나서
// 올리면 한꺼번에 보낸 요청이 모두 제한 전의 횟수를 보고 지나간다.
import 'server-only'

import { createHash, randomBytes } from 'node:crypto'
import { base32 } from '@better-auth/utils/base32'
import { createOTP } from '@better-auth/utils/otp'
import {
  constantTimeEqual,
  symmetricDecrypt,
  symmetricEncrypt,
} from 'better-auth/crypto'
import { and, eq, gt, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import { guard, isGuardFailure, runBatch } from '@/db/batch'
import { totpFactors } from '@/db/schema/totp-factors'
import { verification } from '@/db/schema/verification-tokens'
import { getAuthEnv } from '@/lib/server/env'
import { saveRow } from '@/lib/server/second-factor/store'

const ISSUER = 'GDGoC Yonsei'
const STEP_MS = 30 * 1000
const MAX_FAILURES = 10
const LOCK_MS = 15 * 60 * 1000
const MAX_LOCK_MS = 24 * 60 * 60 * 1000
const RECOVERY_CODES = 10
const SETUP_TTL_MS = 10 * 60 * 1000

const CLEARED = { failedCount: 0, lockedUntil: null }

function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}

/** 앱이 보여 주는 빈칸, 복구 코드의 하이픈, 대문자로 옮겨 적은 것을 맞춘다. */
function normalize(code: string): string {
  return code.replace(/[\s-]/g, '').toLowerCase()
}

/** 코드가 맞는 시간 칸. 기기 시계가 어긋날 수 있어 앞뒤 한 칸까지 본다. */
async function matchingStep(
  encryptedSecret: string,
  code: string
): Promise<number | null> {
  const secret = await symmetricDecrypt({
    key: getAuthEnv().BETTER_AUTH_SECRET,
    data: encryptedSecret,
  })
  const otp = createOTP(base32.decode(secret))
  const current = Math.floor(Date.now() / STEP_MS)
  let matched: number | null = null
  for (const step of [current - 1, current, current + 1]) {
    if (constantTimeEqual(await otp.hotp(step), code)) matched = step
  }
  return matched
}

// 설정 중인 비밀키는 `totp_factor`가 아니라 `verification`에 사용자당 한 행으로 둔다. 휴대폰을 바꿔 다시 등록하다
// 그만두어도 쓰던 인증 앱이 그대로 남는다.
function setupId(userId: string): string {
  return `second-factor:totp-setup:${userId}`
}

/** 새 비밀키를 만들어 설정을 시작한다. 이미 등록한 인증 앱은 설정을 마칠 때까지 그대로 쓸 수 있다. */
export async function beginTotpSetup(
  userId: string,
  account: string
): Promise<{ secret: string; uri: string }> {
  const key = randomBytes(20)
  const secret = base32.encode(key, { padding: false })
  const encrypted = await symmetricEncrypt({
    key: getAuthEnv().BETTER_AUTH_SECRET,
    data: secret,
  })
  await saveRow(setupId(userId), encrypted, SETUP_TTL_MS)

  // 라이브러리는 빈칸을 `+`로 적는데 Key URI Format은 RFC 3986 인코딩이라, 앱에 따라 `+`가 그대로 보인다.
  const uri = createOTP(key).url(ISSUER, account).replaceAll('+', '%20')
  return { secret, uri }
}

/**
 * 첫 코드가 맞으면 인증 앱을 등록하고 복구 코드를 돌려준다. 원문은 이때 한 번만 볼 수 있다. 앞서 등록한 인증 앱과
 * 그 복구 코드는 이때 새것으로 바뀐다. 코드가 틀리면 설정이 남아 있어 다시 넣을 수 있다.
 */
export async function finishTotpSetup(
  userId: string,
  code: string
): Promise<{ recoveryCodes: string[] } | null> {
  const id = setupId(userId)
  const [setup] = await db
    .select({ secret: verification.value })
    .from(verification)
    .where(and(eq(verification.id, id), gt(verification.expiresAt, new Date())))
  if (!setup) return null
  const step = await matchingStep(setup.secret, normalize(code))
  if (step === null) return null

  const codes = Array.from({ length: RECOVERY_CODES }, () =>
    base32.encode(randomBytes(10), { padding: false }).toLowerCase()
  )
  const factor = {
    secret: setup.secret,
    recoveryCodes: JSON.stringify(codes.map(hashRecoveryCode)),
    confirmedAt: new Date(),
    lastStep: step,
    ...CLEARED,
  }
  try {
    await runBatch([
      // 같은 코드로 동시에 마치면 하나만 등록한다. 둘 다 등록하면 먼저 보여 준 복구 코드를 쓸 수 없게 된다.
      guard(
        sql`exists (select 1 from ${verification} where ${verification.id} = ${id} and ${verification.value} = ${setup.secret})`
      ),
      db
        .insert(totpFactors)
        .values({ userId, ...factor })
        .onConflictDoUpdate({ target: totpFactors.userId, set: factor }),
      db.delete(verification).where(eq(verification.id, id)),
    ])
  } catch (error) {
    if (isGuardFailure(error)) return null
    throw error
  }
  return {
    recoveryCodes: codes.map((code) => code.match(/.{4}/g)!.join('-')),
  }
}

/**
 * 시도를 한 번 쓰고 비교할 값을 읽는다. 등록한 인증 앱이 없거나 막혀 있으면 `null`이다. 횟수는 맞는 코드가 나올 때까지
 * 이어서 세고, 10번마다 두 배로(하루까지) 막는다. 같은 길이로만 막으면 소셜 로그인을 훔친 사람이 1년쯤 추측해 맞힐 수 있다.
 */
async function reserveAttempt(userId: string) {
  const now = new Date()
  const attempts = sql`(${totpFactors.failedCount} + 1)`
  // 시프트가 64를 넘으면 0이 되므로 하루를 넘는 7에서 멈춘다.
  const lock = sql`min(${LOCK_MS} * (1 << min(${attempts} / ${MAX_FAILURES} - 1, 7)), ${MAX_LOCK_MS})`
  const [factor] = await db
    .update(totpFactors)
    .set({
      failedCount: attempts,
      lockedUntil: sql`case when ${attempts} % ${MAX_FAILURES} = 0 then ${now.getTime()} + ${lock} end`,
    })
    .where(
      and(
        eq(totpFactors.userId, userId),
        or(isNull(totpFactors.lockedUntil), lte(totpFactors.lockedUntil, now))
      )
    )
    .returning({ secret: totpFactors.secret })
  return factor ?? null
}

/** 복구 코드를 목록에서 뺀다. 확인과 삭제가 한 문장이라 동시에 써도 한 번만 받는다. */
async function spendRecoveryCode(
  userId: string,
  code: string
): Promise<boolean> {
  const hash = hashRecoveryCode(code)
  const [used] = await db
    .update(totpFactors)
    .set({
      ...CLEARED,
      recoveryCodes: sql`(select json_group_array(value) from json_each(${totpFactors.recoveryCodes}) where value <> ${hash})`,
    })
    .where(
      and(
        eq(totpFactors.userId, userId),
        sql`exists (select 1 from json_each(${totpFactors.recoveryCodes}) where value = ${hash})`
      )
    )
    .returning({ userId: totpFactors.userId })
  return used !== undefined
}

/**
 * 인증 앱 코드나 복구 코드를 확인한다. `used`는 맞지만 이미 쓴 코드라 다음 코드를 기다려야 한다는 뜻이다. 엿본
 * 코드를 다시 넣어 제한을 풀지 못하게, `used`는 실패 횟수를 되돌리지 않는다. 복구 코드는 추측할 수 없을 만큼 길어 시도를
 * 세지 않는다. 남이 코드를 일부러 틀려 막아 두어도 본인은 복구 코드로 들어온다.
 */
export async function verifyCode(
  userId: string,
  code: string
): Promise<'ok' | 'wrong' | 'used' | 'locked'> {
  const entered = normalize(code)
  if (!/^\d{6}$/.test(entered)) {
    return (await spendRecoveryCode(userId, entered)) ? 'ok' : 'wrong'
  }

  const factor = await reserveAttempt(userId)
  if (!factor) {
    const [locked] = await db
      .select({ userId: totpFactors.userId })
      .from(totpFactors)
      .where(eq(totpFactors.userId, userId))
    return locked ? 'locked' : 'wrong'
  }

  const step = await matchingStep(factor.secret, entered)
  if (step === null) return 'wrong'
  const [accepted] = await db
    .update(totpFactors)
    .set({ ...CLEARED, lastStep: step })
    .where(
      and(
        eq(totpFactors.userId, userId),
        // 그사이 다른 인증 앱으로 바뀌었으면 옛 비밀키의 코드는 받지 않는다.
        eq(totpFactors.secret, factor.secret),
        lt(totpFactors.lastStep, step)
      )
    )
    .returning({ userId: totpFactors.userId })
  return accepted ? 'ok' : 'used'
}

/** 인증 앱과 남은 복구 코드를 지운다. `condition`이 맞지 않으면 지우지 않고 `false`를 돌려준다. */
export async function removeTotp(
  userId: string,
  condition?: SQL
): Promise<boolean> {
  const removed = await db
    .delete(totpFactors)
    .where(and(eq(totpFactors.userId, userId), condition))
    .returning({ userId: totpFactors.userId })
  return removed.length > 0
}
