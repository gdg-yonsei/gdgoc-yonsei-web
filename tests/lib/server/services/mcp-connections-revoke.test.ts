// @vitest-environment node
/** 연결 해제가 실제 Better Auth가 저장한 인가 코드를 지우는지 로컬 D1로 확인한다. */
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { oauthConsent } from '@/db/schema/oauth'
import { verification } from '@/db/schema/verification-tokens'
import { signInTestUser } from '@/tests/helpers/auth-test-db'
import {
  getTestDb,
  interleave,
  queryLog,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const ORIGIN = 'http://localhost:3000'
const REDIRECT_URI = 'https://client.example/callback'

// DB에 마이그레이션을 적용하고 인증 모듈을 읽는 데 몇 초가 걸린다. 첫 테스트의 제한 시간에 넣지 않는다.
beforeAll(async () => {
  await getTestDb()
  await import('@/app/api/auth/[...all]/route')
}, 60_000)

async function call(path: string, init?: RequestInit) {
  const { GET, POST } = await import('@/app/api/auth/[...all]/route')
  const request = new Request(`${ORIGIN}/api/auth${path}`, init)
  return request.method === 'GET' ? GET(request) : POST(request)
}

async function register(): Promise<string> {
  const response = await call('/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test client',
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
    }),
  })
  return ((await response.json()) as { client_id: string }).client_id
}

/** 동의까지 마쳐 교환하지 않은 인가 코드를 하나 남긴다. */
async function issueCode(cookie: string, clientId: string, state: string) {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: 'gyms:read',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/api/mcp`,
    state,
  })
  const response = await call(`/oauth2/authorize?${query.toString()}`, {
    headers: { cookie },
  })
  const location = new URL(response.headers.get('location') ?? '', ORIGIN)
  if (location.pathname !== '/auth/mcp-consent') return
  await call('/oauth2/consent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
    body: JSON.stringify({
      accept: true,
      oauth_query: location.search.slice(1),
    }),
  })
}

async function codeStates(): Promise<string[]> {
  const { db } = await getTestDb()
  const rows = await db.select({ value: verification.value }).from(verification)
  return rows
    .map(({ value }) => {
      try {
        const parsed = JSON.parse(value) as {
          type?: string
          query?: { state?: string }
        }
        return parsed.type === 'authorization_code'
          ? (parsed.query?.state ?? null)
          : null
      } catch {
        return null
      }
    })
    .filter((state): state is string => state !== null)
    .sort()
}

describe('revokeMcpConnection with stored authorization codes', () => {
  it('deletes only this member’s codes for this client without reading the table into memory', async () => {
    const { db } = await getTestDb()
    const { revokeMcpConnection } =
      await import('@/lib/server/services/admin/mcp-connections')
    const me = await signInTestUser('MEMBER')
    const other = await signInTestUser('MEMBER')
    const clientId = await register()
    const otherClientId = await register()

    await issueCode(me.cookie, clientId, 'mine-1')
    await issueCode(me.cookie, clientId, 'mine-2')
    // state에 내 id를 적어 넣은 다른 사용자의 코드는 내 것이 아니다.
    await issueCode(other.cookie, clientId, `"userId":"${me.userId}"`)
    await issueCode(me.cookie, otherClientId, 'my-other-client')
    await db.insert(verification).values({
      identifier: 'unrelated',
      value: 'email-verification-token',
      expiresAt: new Date(Date.now() + 60_000),
    })
    expect(await codeStates()).toHaveLength(4)

    queryLog.length = 0
    await expect(
      revokeMcpConnection(
        { userId: me.userId, role: 'MEMBER', scopes: 'session', via: 'web' },
        clientId
      )
    ).resolves.toMatchObject({ ok: true })

    // 인가 코드 값(공격자가 크기를 정할 수 있다)은 DB 밖으로 읽어 오지 않는다.
    expect(
      queryLog.filter((statement) =>
        /^select\b.*"token".*from "verificationToken"/i.test(statement)
      )
    ).toEqual([])

    expect(await codeStates()).toEqual(
      [`"userId":"${me.userId}"`, 'my-other-client'].sort()
    )
    await expect(
      db
        .select({ id: verification.id })
        .from(verification)
        .where(eq(verification.identifier, 'unrelated'))
    ).resolves.toHaveLength(1)
  })
})

describe('listMcpConnections', () => {
  it('returns values the client cannot choose: its id and where it receives codes', async () => {
    const { listMcpConnections } =
      await import('@/lib/server/services/admin/mcp-connections')
    const me = await signInTestUser('MEMBER')
    const clientId = await register()
    await issueCode(me.cookie, clientId, 'listed')

    const result = await listMcpConnections({
      userId: me.userId,
      role: 'MEMBER',
      scopes: 'session',
      via: 'web',
    })
    expect(result).toMatchObject({
      ok: true,
      data: [
        {
          clientId,
          name: 'Test client',
          metadataHost: null,
          destinations: [
            { kind: 'website', address: 'https://client.example' },
          ],
        },
      ],
    })
  })

  it('answers NOT_FOUND when another tab revokes the connection just before', async () => {
    const { db } = await getTestDb()
    const { revokeMcpConnection } =
      await import('@/lib/server/services/admin/mcp-connections')
    const me = await signInTestUser('MEMBER')
    const clientId = await register()
    await issueCode(me.cookie, clientId, 'raced')
    const revoke = () =>
      revokeMcpConnection(
        { userId: me.userId, role: 'MEMBER', scopes: 'session', via: 'web' },
        clientId
      )
    interleave(/delete from "oauth_consent"/, () =>
      db.delete(oauthConsent).where(eq(oauthConsent.clientId, clientId))
    )

    await expect(revoke()).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
    expect(takePendingInterleave()).toBe(false)
    // 되돌려진 batch는 인가 코드와 등록도 건드리지 않는다.
    expect(await codeStates()).toContain('raced')
  })
})
