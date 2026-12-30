// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { passkeys } from '@/db/schema/authenticators'
import { totpFactors } from '@/db/schema/totp-factors'
import type { Actor } from '@/lib/server/services/admin/types'
import { getTestDb, queryLog } from '@/tests/helpers/d1-test-db'
import {
  createSession,
  createUser,
  registerPasskey,
} from '@/tests/lib/server/second-factor/fixtures'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  hasSecondFactor,
  isSessionVerified,
  recordSecondFactor,
  requireStepUp,
} from '@/lib/server/second-factor'
import { purposes, SIGN_IN } from '@/lib/server/second-factor/purpose'
import { beginTotpSetup } from '@/lib/server/second-factor/totp'

beforeAll(async () => {
  await getTestDb()
}, 60_000)

async function addTotp(userId: string) {
  const { db } = await getTestDb()
  await db
    .insert(totpFactors)
    .values({ userId, secret: 'x', confirmedAt: new Date() })
}

describe('등록한 수단', () => {
  it('없으면 없다고 한다', async () => {
    const userId = await createUser()
    await registerPasskey(await createUser())
    expect(await hasSecondFactor(userId)).toBe(false)
  })

  it('패스키나 인증 앱이 하나라도 있으면 있다', async () => {
    const withPasskey = await createUser()
    await registerPasskey(withPasskey)
    expect(await hasSecondFactor(withPasskey)).toBe(true)
    const withTotp = await createUser()
    await addTotp(withTotp)
    expect(await hasSecondFactor(withTotp)).toBe(true)
  })

  it('본인 확인을 한 적이 없는 패스키는 확인 화면을 통과하지 못하므로 세지 않는다', async () => {
    const userId = await createUser()
    await registerPasskey(userId, { userVerified: false })
    expect(await hasSecondFactor(userId)).toBe(false)
  })

  it('설정 중인 인증 앱은 세지 않는다', async () => {
    const userId = await createUser()
    await beginTotpSetup(userId, 'user@example.com')
    expect(await hasSecondFactor(userId)).toBe(false)
  })

  it('지우려는 수단을 빼고 남는지 본다', async () => {
    const userId = await createUser()
    await registerPasskey(userId)
    const { db } = await getTestDb()
    const [passkey] = await db
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(eq(passkeys.userId, userId))
    expect(await hasSecondFactor(userId, { passkeyId: passkey!.id })).toBe(
      false
    )
    expect(await hasSecondFactor(userId, { totp: true })).toBe(true)
    await addTotp(userId)
    expect(await hasSecondFactor(userId, { passkeyId: passkey!.id })).toBe(true)
  })
})

describe('로그인 확인', () => {
  it('확인한 세션만 확인된 것으로 본다', async () => {
    const userId = await createUser()
    const session = await createSession(userId)
    const other = await createSession(userId)
    expect(await isSessionVerified(session.id)).toBe(false)
    await recordSecondFactor(session, SIGN_IN)
    expect(await isSessionVerified(session.id)).toBe(true)
    expect(await isSessionVerified(other.id)).toBe(false)
    expect(await isSessionVerified(randomUUID())).toBe(false)
  })

  it('동작 확인은 로그인 확인이 아니다', async () => {
    const session = await createSession(await createUser())
    await recordSecondFactor(session, purposes.addPasskey())
    expect(await isSessionVerified(session.id)).toBe(false)
  })
})

describe('requireStepUp', () => {
  const purpose = purposes.deleteMember('a')

  async function superAdmin(): Promise<Actor & { sessionId: string }> {
    const session = await createSession(await createUser())
    return {
      userId: session.userId,
      role: 'SUPER_ADMIN',
      scopes: 'session',
      via: 'web',
      sessionId: session.id,
    }
  }

  const loginOf = (actor: Actor & { sessionId: string }) => ({
    id: actor.sessionId,
    userId: actor.userId,
  })

  it('최고관리자가 아니면 DB를 보지 않고 통과한다', async () => {
    queryLog.length = 0
    const lead: Actor = {
      userId: 'lead',
      role: 'LEAD',
      scopes: 'session',
      via: 'web',
    }
    expect(await requireStepUp(lead, purpose)).toMatchObject({ ok: true })
    expect(queryLog).toEqual([])
  })

  it('확인이 없으면 무엇을 확인할지 돌려준다', async () => {
    expect(await requireStepUp(await superAdmin(), purpose)).toEqual({
      ok: false,
      code: 'SECOND_FACTOR_REQUIRED',
      message: expect.any(String) as string,
      purpose,
    })
  })

  it('확인 한 번으로 한 번만 통과한다', async () => {
    const actor = await superAdmin()
    await recordSecondFactor(loginOf(actor), purpose)
    expect(await requireStepUp(actor, purpose)).toMatchObject({ ok: true })
    expect(await requireStepUp(actor, purpose)).toMatchObject({
      ok: false,
      code: 'SECOND_FACTOR_REQUIRED',
    })
  })

  it('다른 대상이나 다른 세션의 확인으로는 통과하지 못한다', async () => {
    const actor = await superAdmin()
    await recordSecondFactor(loginOf(actor), purpose)
    expect(
      await requireStepUp(actor, purposes.deleteMember('b'))
    ).toMatchObject({ ok: false, purpose: purposes.deleteMember('b') })
    const elsewhere = await createSession(actor.userId)
    expect(
      await requireStepUp({ ...actor, sessionId: elsewhere.id }, purpose)
    ).toMatchObject({ ok: false, code: 'SECOND_FACTOR_REQUIRED' })
  })

  it('로그인할 때 한 확인으로는 통과하지 못한다', async () => {
    const actor = await superAdmin()
    await recordSecondFactor(loginOf(actor), SIGN_IN)
    expect(await requireStepUp(actor, purpose)).toMatchObject({
      ok: false,
      code: 'SECOND_FACTOR_REQUIRED',
    })
  })

  it('웹 세션이 아니거나 세션을 모르면 확인이 있어도 거부한다', async () => {
    const actor = await superAdmin()
    await recordSecondFactor(loginOf(actor), purpose)
    expect(
      await requireStepUp({ ...actor, via: 'mcp' }, purpose)
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(
      await requireStepUp({ ...actor, sessionId: undefined }, purpose)
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})
