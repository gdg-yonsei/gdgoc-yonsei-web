// @vitest-environment node
/** 아무도 승인하지 않은 OAuth 클라이언트 등록의 정리와 개수 상한을 메모리 Postgres로 확인한다. */
import { eq, inArray, like } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { oauthClient, oauthConsent, oauthRefreshToken } from '@/db/schema/oauth'
import { users } from '@/db/schema/users'
import { getTestDb, queryLog, rows } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  MAX_UNAPPROVED_DCR_CLIENTS,
  createRegistrationGate,
  pruneUnusedOauthClients,
} from '@/lib/mcp/client-registry'
import { revokeMcpConnection } from '@/lib/server/services/admin/mcp-connections'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const NOW = new Date('2026-12-25T00:00:00Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS)

let userId: string

async function addClient(
  clientId: string,
  at: Date,
  extra: Partial<typeof oauthClient.$inferInsert> = {}
) {
  const { db } = await getTestDb()
  await db.insert(oauthClient).values({
    clientId,
    redirectUris: ['https://client.example/callback'],
    createdAt: at,
    updatedAt: at,
    ...extra,
  })
}

async function addConsent(clientId: string) {
  const { db } = await getTestDb()
  await db.insert(oauthConsent).values({
    clientId,
    userId,
    scopes: ['gyms:read'],
    createdAt: NOW,
    updatedAt: NOW,
  })
}

async function addRefreshToken(
  clientId: string,
  { revoked, expiresAt }: { revoked?: Date; expiresAt: Date }
) {
  const { db } = await getTestDb()
  await db.insert(oauthRefreshToken).values({
    token: crypto.randomUUID(),
    clientId,
    userId,
    scopes: ['gyms:read'],
    createdAt: daysAgo(60),
    expiresAt,
    revoked: revoked ?? null,
  })
}

async function remaining(prefix: string) {
  const { db } = await getTestDb()
  const found = await db
    .select({ clientId: oauthClient.clientId })
    .from(oauthClient)
    .where(like(oauthClient.clientId, `${prefix}%`))
  return found.map((row) => row.clientId).sort()
}

/** `count`개의 승인되지 않은 DCR 등록을 한 문장으로 넣는다. 번호가 작을수록 오래됐다. */
async function fill(count: number, newestAt: Date) {
  await rows(
    `with recursive numbers(n) as (select 1 union all select n + 1 from numbers where n < ?2)
     insert into oauth_client (id, "clientId", "redirectUris", "createdAt", "updatedAt")
     select 'fill-' || n, printf('fill-%04d', n), '[]', ?1 - (?2 - n) * 1000, ?1 - (?2 - n) * 1000
     from numbers`,
    newestAt.getTime(),
    count
  )
}

beforeAll(async () => {
  const { db } = await getTestDb()
  const [user] = await db
    .insert(users)
    .values({ name: 'Member', email: 'registry@example.com', role: 'MEMBER' })
    .returning({ id: users.id })
  userId = user!.id
}, 60_000)

beforeEach(async () => {
  const { db } = await getTestDb()
  await db.delete(oauthClient)
})

describe('pruneUnusedOauthClients', () => {
  it('deletes registrations nobody approved for 30 days and keeps the rest', async () => {
    await addClient('p-old', daysAgo(31))
    await addClient('p-recent', daysAgo(29))
    await addClient('p-old-approved', daysAgo(400))
    await addConsent('p-old-approved')
    await addClient('p-old-live-token', daysAgo(31))
    await addRefreshToken('p-old-live-token', {
      expiresAt: new Date(NOW.getTime() + DAY_MS),
    })
    await addClient('p-old-trusted', daysAgo(400), { skipConsent: true })
    // 문서로 확인하는 클라이언트(CIMD)의 updatedAt은 마지막으로 확인한 시각이다.
    await addClient('https://p-cimd.example/client.json', daysAgo(400), {
      clientDiscoveryId: 'cimd',
      updatedAt: daysAgo(1),
    })
    await addClient('https://p-cimd-stale.example/client.json', daysAgo(400), {
      clientDiscoveryId: 'cimd',
    })

    await expect(pruneUnusedOauthClients(NOW)).resolves.toBe(2)

    expect(await remaining('p-')).toEqual([
      'p-old-approved',
      'p-old-live-token',
      'p-old-trusted',
      'p-recent',
    ])
    expect(await remaining('https://p-cimd')).toEqual([
      'https://p-cimd.example/client.json',
    ])
  })

  it('counts from the disconnect and is not held back by revoked or expired tokens', async () => {
    const { db } = await getTestDb()
    await addClient('d-long-ago', daysAgo(400), { updatedAt: daysAgo(31) })
    await addRefreshToken('d-long-ago', {
      revoked: daysAgo(31),
      expiresAt: new Date(NOW.getTime() + DAY_MS),
    })
    await addRefreshToken('d-long-ago', { expiresAt: daysAgo(40) })
    await addClient('d-recently', daysAgo(400), { updatedAt: daysAgo(2) })
    await addRefreshToken('d-recently', {
      revoked: daysAgo(2),
      expiresAt: new Date(NOW.getTime() + DAY_MS),
    })

    await expect(pruneUnusedOauthClients(NOW)).resolves.toBe(1)

    expect(await remaining('d-')).toEqual(['d-recently'])
    // 지운 클라이언트의 토큰 행도 함께 사라진다.
    expect(
      await db
        .select({ id: oauthRefreshToken.id })
        .from(oauthRefreshToken)
        .where(eq(oauthRefreshToken.clientId, 'd-long-ago'))
    ).toEqual([])
  })

  it('starts the 30 days again when a member disconnects a registered client', async () => {
    const { db } = await getTestDb()
    await addClient('r-dcr', daysAgo(400))
    await addConsent('r-dcr')
    const validatedAt = daysAgo(3)
    await addClient('https://r-cimd.example/client.json', daysAgo(400), {
      clientDiscoveryId: 'cimd',
      updatedAt: validatedAt,
    })
    await addConsent('https://r-cimd.example/client.json')
    const me = {
      userId,
      role: 'MEMBER',
      scopes: 'session',
      via: 'web',
    } as const

    const before = Date.now()
    await revokeMcpConnection(me, 'r-dcr')
    await revokeMcpConnection(me, 'https://r-cimd.example/client.json')

    const rows = await db
      .select({
        clientId: oauthClient.clientId,
        updatedAt: oauthClient.updatedAt,
      })
      .from(oauthClient)
      .where(
        inArray(oauthClient.clientId, [
          'r-dcr',
          'https://r-cimd.example/client.json',
        ])
      )
    const updatedAt = (clientId: string) =>
      rows.find((row) => row.clientId === clientId)!.updatedAt!.getTime()
    expect(updatedAt('r-dcr')).toBeGreaterThanOrEqual(before - 1000)
    // CIMD의 updatedAt은 라이브러리가 문서를 확인한 시각으로 쓰므로 건드리지 않는다.
    expect(updatedAt('https://r-cimd.example/client.json')).toBe(
      validatedAt.getTime()
    )
    await expect(pruneUnusedOauthClients(new Date())).resolves.toBe(0)
    expect(await remaining('r-')).toEqual(['r-dcr'])
  })
})

describe('the cap on unapproved dynamic registrations', () => {
  it('lets a registration in without counting the table every time', async () => {
    await fill(3, daysAgo(1))
    const makeRoom = createRegistrationGate()

    await expect(makeRoom(NOW)).resolves.toBe(true)
    queryLog.length = 0
    await expect(makeRoom(NOW)).resolves.toBe(true)
    await expect(makeRoom(new Date(NOW.getTime() + 1000))).resolves.toBe(true)

    expect(queryLog).toEqual([])
    expect(await remaining('fill-')).toHaveLength(3)
  })

  // 서버를 켠 직후 등록이 몰리면 모두 같은 개수를 세고 상한을 넘겨 통과할 수 있었다.
  it('does not let registrations that arrive together pass the cap', async () => {
    await fill(MAX_UNAPPROVED_DCR_CLIENTS - 5, new Date(NOW.getTime() - 60_000))
    const makeRoom = createRegistrationGate()

    const answers = await Promise.all(
      Array.from({ length: 20 }, () => makeRoom(NOW))
    )
    expect(answers.filter(Boolean)).toHaveLength(5)
  })

  it('makes room for each registration that arrives together while old ones remain', async () => {
    await fill(MAX_UNAPPROVED_DCR_CLIENTS - 5, daysAgo(1))
    const makeRoom = createRegistrationGate()

    const answers = await Promise.all(
      Array.from({ length: 20 }, () => makeRoom(NOW))
    )
    expect(answers.filter(Boolean)).toHaveLength(20)
    // 다섯은 빈자리에, 열다섯은 지운 자리에 들어간다.
    expect(await remaining('fill-')).toHaveLength(
      MAX_UNAPPROVED_DCR_CLIENTS - 20
    )
  })

  it('deletes the oldest unapproved registration to make room when the cap is reached', async () => {
    await fill(MAX_UNAPPROVED_DCR_CLIENTS, daysAgo(1))
    // 승인된 클라이언트와 CIMD 클라이언트는 세지도 지우지도 않는다.
    await addClient('cap-approved', daysAgo(900))
    await addConsent('cap-approved')
    await addClient('https://cap-cimd.example/client.json', daysAgo(900), {
      clientDiscoveryId: 'cimd',
    })
    const makeRoom = createRegistrationGate()

    await expect(makeRoom(NOW)).resolves.toBe(true)

    const left = await remaining('fill-')
    expect(left).toHaveLength(MAX_UNAPPROVED_DCR_CLIENTS - 1)
    expect(left).not.toContain('fill-0001')
    expect(left).toContain('fill-0002')
    expect(await remaining('cap-')).toEqual(['cap-approved'])
    expect(await remaining('https://cap-cimd')).toHaveLength(1)
  })

  it('refuses when every registration is less than an hour old, then stops asking the database', async () => {
    await fill(MAX_UNAPPROVED_DCR_CLIENTS, new Date(NOW.getTime() - 60_000))
    const makeRoom = createRegistrationGate()

    await expect(makeRoom(NOW)).resolves.toBe(false)
    expect(await remaining('fill-')).toHaveLength(MAX_UNAPPROVED_DCR_CLIENTS)

    queryLog.length = 0
    await expect(makeRoom(new Date(NOW.getTime() + 5000))).resolves.toBe(false)
    expect(queryLog).toEqual([])

    // 가장 오래된 등록이 한 시간을 넘기면 다시 자리가 난다.
    await expect(makeRoom(new Date(NOW.getTime() + HOUR_MS))).resolves.toBe(
      true
    )
    expect(await remaining('fill-')).not.toContain('fill-0001')
  })
})

describe('POST /oauth2/register at the cap', () => {
  it('answers temporarily_unavailable instead of storing another client', async () => {
    const { POST } = await import('@/app/api/auth/[...all]/route')
    await fill(MAX_UNAPPROVED_DCR_CLIENTS, new Date(Date.now() - 60_000))

    const response = await POST(
      new Request('http://localhost:3000/api/auth/oauth2/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'One too many',
          redirect_uris: ['https://client.example/callback'],
          token_endpoint_auth_method: 'none',
        }),
      })
    )

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      error: 'temporarily_unavailable',
    })
    const { db } = await getTestDb()
    expect(await db.$count(oauthClient)).toBe(MAX_UNAPPROVED_DCR_CLIENTS)
  }, 60_000)
})
