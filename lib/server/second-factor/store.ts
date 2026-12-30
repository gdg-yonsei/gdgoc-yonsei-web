// 패스키 challenge와 동작 확인(grant)은 Better Auth와 같이 쓰는 `verification` 테이블에 세션·목적마다 한 행으로
// 둔다. 꺼내는 문장이 곧 지우는 문장이라 동시에 와도 한 번만 쓰인다. 만료된 행은 읽을 때 거르고, 정리는
// Better Auth가 한다.
import 'server-only'

import { createHash } from 'node:crypto'
import { and, eq, gt } from 'drizzle-orm'
import { db } from '@/db'
import { verification } from '@/db/schema/verification-tokens'

type Kind = 'challenge' | 'grant'

const TTL_MS: Record<Kind, number> = {
  challenge: 5 * 60 * 1000,
  grant: 2 * 60 * 1000,
}

// Better Auth가 쓰는 식별자와 겹치지 않는 접두사다. 목적은 길이가 정해지지 않아 해시로 담는다.
function rowId(kind: Kind, sessionId: string, purpose: string): string {
  const hash = createHash('sha256').update(purpose).digest('hex')
  return `second-factor:${kind}:${sessionId}:${hash}`
}

/** 이 id의 값을 새것으로 바꾼다. 앞의 값은 만료됐는지와 무관하게 사라진다. */
export async function saveRow(
  id: string,
  value: string,
  ttlMs: number
): Promise<void> {
  const saved = { value, expiresAt: new Date(Date.now() + ttlMs) }
  await db
    .insert(verification)
    .values({ id, identifier: id, ...saved })
    .onConflictDoUpdate({
      target: verification.id,
      set: { ...saved, updatedAt: new Date() },
    })
}

async function save(
  kind: Kind,
  sessionId: string,
  purpose: string,
  value: string
): Promise<void> {
  await saveRow(rowId(kind, sessionId, purpose), value, TTL_MS[kind])
}

async function take(
  kind: Kind,
  sessionId: string,
  purpose: string
): Promise<string | null> {
  const [taken] = await db
    .delete(verification)
    .where(
      and(
        eq(verification.id, rowId(kind, sessionId, purpose)),
        gt(verification.expiresAt, new Date())
      )
    )
    .returning({ value: verification.value })
  return taken?.value ?? null
}

/** 패스키가 서명할 값을 저장한다. 같은 목적으로 다시 시작하면 앞의 것은 쓸 수 없다. */
export async function saveChallenge(
  sessionId: string,
  purpose: string,
  challenge: string
): Promise<void> {
  await save('challenge', sessionId, purpose, challenge)
}

export async function takeChallenge(
  sessionId: string,
  purpose: string
): Promise<string | null> {
  return take('challenge', sessionId, purpose)
}

/** 이 세션이 이 목적의 2차 인증을 마쳤다고 남긴다. */
export async function saveGrant(
  sessionId: string,
  purpose: string
): Promise<void> {
  await save('grant', sessionId, purpose, 'granted')
}

/** 확인을 쓴다. 쓸 수 있는 확인이 있었으면 참이고, 다시 부르면 거짓이다. */
export async function takeGrant(
  sessionId: string,
  purpose: string
): Promise<boolean> {
  return (await take('grant', sessionId, purpose)) !== null
}
