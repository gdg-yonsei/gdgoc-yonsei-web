// @vitest-environment node
import { createOTP } from '@better-auth/utils/otp'
import { base32 } from '@better-auth/utils/base32'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { passkeys } from '@/db/schema/authenticators'
import type { Role } from '@/db/schema/users'
import {
  emptyTables,
  getTestDb,
  interleave,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'
import {
  createSession,
  createUser,
  registerPasskey,
} from '@/tests/lib/server/second-factor/fixtures'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import { purposes } from '@/lib/server/second-factor/purpose'
import { saveGrant } from '@/lib/server/second-factor/store'
import {
  confirmTotpSetup,
  disableTotp,
  listSecondFactors,
  startTotpSetup,
} from '@/lib/server/services/admin/second-factor-settings'
import type { Actor } from '@/lib/server/services/admin/types'

const login = () => ({ email: 'me@example.com', signedInAt: new Date() })
const code = (secret: string) =>
  createOTP(base32.decode(secret)).hotp(Math.floor(Date.now() / 30_000))

async function actorOf(role: Role): Promise<Actor & { sessionId: string }> {
  const userId = await createUser(role)
  const session = await createSession(userId)
  return { userId, role, scopes: 'session', via: 'web', sessionId: session.id }
}

async function register(actor: Actor) {
  const started = await startTotpSetup(actor, login())
  if (!started.ok) throw new Error(started.message)
  return confirmTotpSetup(actor, await code(started.data.secret))
}

beforeEach(emptyTables)

describe('the authenticator app of a member', () => {
  it('is registered with the first code and shows recovery codes once', async () => {
    const actor = await actorOf('LEAD')
    const started = await startTotpSetup(actor, login())
    if (!started.ok) throw new Error(started.message)
    expect(await confirmTotpSetup(actor, 'nope')).toMatchObject({ ok: false })
    expect((await listSecondFactors(actor.userId)).totpSince).toBeNull()

    const registered = await confirmTotpSetup(
      actor,
      await code(started.data.secret)
    )
    expect(registered).toMatchObject({ ok: true })
    const listed = await listSecondFactors(actor.userId)
    expect(listed.totpSince).toBeInstanceOf(Date)
    expect(JSON.stringify(listed)).not.toContain(started.data.secret)

    expect((await disableTotp(actor)).ok).toBe(true)
    expect((await listSecondFactors(actor.userId)).totpSince).toBeNull()
  })

  it('cannot be started from an old sign-in, over MCP or before approval', async () => {
    const actor = await actorOf('LEAD')
    expect(
      await startTotpSetup(actor, {
        email: 'me@example.com',
        signedInAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      })
    ).toMatchObject({ ok: false, code: 'VALIDATION' })
    for (const other of [
      { ...actor, via: 'mcp' as const },
      { ...actor, role: 'UNVERIFIED' as const },
    ]) {
      expect(await startTotpSetup(other, login())).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
      expect(await disableTotp(other)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    }
  })
})

describe('the authenticator app of a super admin', () => {
  it('is set up and removed only after confirming', async () => {
    const actor = await actorOf('SUPER_ADMIN')
    await registerPasskey(actor.userId)
    expect(await startTotpSetup(actor, login())).toMatchObject({
      code: 'SECOND_FACTOR_REQUIRED',
      purpose: purposes.setTotp(),
    })
    await saveGrant(actor.sessionId, purposes.setTotp())
    expect(await register(actor)).toMatchObject({ ok: true })

    expect(await disableTotp(actor)).toMatchObject({
      code: 'SECOND_FACTOR_REQUIRED',
      purpose: purposes.removeTotp(),
    })
    await saveGrant(actor.sessionId, purposes.removeTotp())
    expect((await disableTotp(actor)).ok).toBe(true)
  })

  it('stays when the passkey is deleted at the same time', async () => {
    const actor = await actorOf('SUPER_ADMIN')
    await saveGrant(actor.sessionId, purposes.setTotp())
    await register(actor)
    await registerPasskey(actor.userId)
    await saveGrant(actor.sessionId, purposes.removeTotp())
    interleave(/delete from "totp_factor"/, async () => {
      const { db } = await getTestDb()
      await db.delete(passkeys).where(eq(passkeys.userId, actor.userId))
    })
    expect(await disableTotp(actor)).toMatchObject({ code: 'CONFLICT' })
    expect(takePendingInterleave()).toBe(false)
    expect((await listSecondFactors(actor.userId)).totpSince).not.toBeNull()
  })

  it('stays when it is the only method', async () => {
    const actor = await actorOf('SUPER_ADMIN')
    await saveGrant(actor.sessionId, purposes.setTotp())
    await register(actor)
    await saveGrant(actor.sessionId, purposes.removeTotp())
    expect(await disableTotp(actor)).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
    // 본인 확인을 못 하는 패스키는 대신할 수 없다.
    await registerPasskey(actor.userId, { userVerified: false })
    expect(await disableTotp(actor)).toMatchObject({ code: 'CONFLICT' })
    expect((await listSecondFactors(actor.userId)).totpSince).not.toBeNull()
  })
})
