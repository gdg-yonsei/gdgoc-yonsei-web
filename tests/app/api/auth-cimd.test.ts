// @vitest-environment node
/** CIMD(Client ID Metadata Document) 클라이언트의 문서가 바뀔 때 동의·토큰이 어떻게 되는지 확인한다. */
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { oauthConsent, oauthRefreshToken } from '@/db/schema/oauth'
import { signInTestUser } from '@/tests/helpers/auth-test-db'
import { getTestDb } from '@/tests/helpers/d1-test-db'

const { documents } = vi.hoisted(() => ({
  documents: new Map<string, Record<string, unknown>>(),
}))

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
// 문서를 매번 다시 받게 해 변경이 바로 반영되게 한다.
vi.mock('@/lib/mcp/client-metadata-fetch', () => ({
  fetchClientMetadataResource: (url: string) => {
    const document = documents.get(url)
    return Promise.resolve(
      document
        ? Response.json(document, { headers: { 'cache-control': 'no-store' } })
        : new Response(null, { status: 404 })
    )
  },
}))

const ORIGIN = 'http://localhost:3000'
const CLIENT_ID = 'https://client.example/oauth/metadata.json'
const FIRST = 'https://client.example/callback'
const SECOND = 'https://client.example/other-callback'
const MOVED = 'https://moved.example/callback'

// 호출 한도는 모듈을 읽을 때의 Date.now를 잡아 두므로, 읽기 전에 앞당길 수 있는 시계로 바꾼다.
let clockOffset = 0
let stoppedAt: number | undefined
const realNow = Date.now.bind(Date)
vi.spyOn(Date, 'now').mockImplementation(
  () => (stoppedAt ?? realNow()) + clockOffset
)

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

async function authorize(cookie: string, redirectUri: string): Promise<URL> {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    scope: 'gyms:read offline_access',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/api/mcp`,
  })
  const response = await call(`/oauth2/authorize?${query.toString()}`, {
    headers: { cookie },
  })
  expect(response.status).toBe(302)
  return new URL(response.headers.get('location') ?? '', ORIGIN)
}

async function allow(cookie: string, consentPage: URL): Promise<URL> {
  expect(consentPage.pathname).toBe('/auth/mcp-consent')
  const response = await call('/oauth2/consent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
    body: JSON.stringify({
      accept: true,
      oauth_query: consentPage.search.slice(1),
    }),
  })
  const { url } = (await response.json()) as { url: string }
  return new URL(url)
}

/** 인가 코드를 토큰으로 바꾼다(PKCE verifier는 RFC 7636 부록 B의 값). */
async function exchange(code: string, redirectUri: string) {
  const response = await call('/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: CLIENT_ID,
      redirect_uri: redirectUri,
      code_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      resource: `${ORIGIN}/api/mcp`,
    }).toString(),
  })
  expect(response.status).toBe(200)
}

function publish(redirectUris: string[], clientId = CLIENT_ID) {
  documents.set(clientId, {
    client_id: clientId,
    client_name: 'Metadata client',
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
  })
}

async function grants(userId: string) {
  const { db } = await getTestDb()
  const [consents, tokens] = await Promise.all([
    db.select().from(oauthConsent).where(eq(oauthConsent.userId, userId)),
    db
      .select({ revoked: oauthRefreshToken.revoked })
      .from(oauthRefreshToken)
      .where(eq(oauthRefreshToken.userId, userId)),
  ])
  return { consents: consents.length, tokens }
}

describe('client metadata document changes', () => {
  beforeEach(() => {
    publish([FIRST])
  })

  it('drops consent and refresh tokens when the document moves its redirect URIs', async () => {
    const { userId, cookie } = await signInTestUser('LEAD')
    const approved = await allow(cookie, await authorize(cookie, FIRST))
    await exchange(approved.searchParams.get('code') ?? '', FIRST)
    expect(await grants(userId)).toEqual({
      consents: 1,
      tokens: [{ revoked: null }],
    })

    publish([MOVED])
    const next = await authorize(cookie, MOVED)
    expect(next.origin).toBe(ORIGIN)
    expect(next.pathname).toBe('/auth/mcp-consent')
    expect(await grants(userId)).toEqual({
      consents: 0,
      tokens: [{ revoked: expect.any(Date) }],
    })
  })

  // 로그인·계속 진행 뒤의 재개는 POST로 온다. 서명 쿼리는 동의 취소 전에 받아 둔 것일 수 있다.
  it('asks again when a sign-in resumes an older request for another target', async () => {
    const { cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    publish([FIRST, MOVED])
    const signIn = await authorize('', MOVED)
    expect(signIn.pathname).toBe('/auth/sign-in')
    await allow(cookie, await authorize(cookie, FIRST))

    const response = await call('/oauth2/continue', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
      body: JSON.stringify({
        postLogin: true,
        oauth_query: signIn.search.slice(1),
      }),
    })
    const { url } = (await response.json()) as { url: string }
    expect(new URL(url, ORIGIN).pathname).toBe('/auth/mcp-consent')
  })

  it('keeps consent while the redirect URIs stay the same', async () => {
    const { userId, cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    documents.set(CLIENT_ID, {
      ...documents.get(CLIENT_ID),
      client_name: 'Renamed client',
    })
    const next = await authorize(cookie, FIRST)
    expect(next.origin).toBe('https://client.example')
    expect(next.searchParams.get('code')).toBeTruthy()
    expect((await grants(userId)).consents).toBe(1)
  })

  it('asks again when the document adds a second redirect target', async () => {
    const { cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    publish([FIRST, MOVED])
    const next = await authorize(cookie, MOVED)
    expect(next.pathname).toBe('/auth/mcp-consent')
    // 대상이 둘인 동안에는 이미 동의한 뒤에도 다시 묻는다.
    await allow(cookie, next)
    expect((await authorize(cookie, FIRST)).pathname).toBe('/auth/mcp-consent')
  })

  it('keeps consent when a path changes on the same target', async () => {
    const { userId, cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    publish([SECOND])
    const next = await authorize(cookie, SECOND)
    expect(next.searchParams.get('code')).toBeTruthy()
    expect((await grants(userId)).consents).toBe(1)
  })
})

// 로그인하지 않은 방문자가 아무 URL이나 client_id로 보내면 서버가 그 문서를 받으러 간다.
// 그 요청이 받기 한도를 다 써도 이미 승인된 앱은 계속 연결돼야 한다.
// 요청을 130번까지 차례로 보내므로 느린 CI에서는 기본 제한 시간을 넘는다.
describe('metadata fetches started by strangers', { timeout: 60_000 }, () => {
  // 한도는 1분 창으로 센다. 테스트마다 새 창에서 시작하고, 느린 컴퓨터에서도 요청이 모두 같은 창에 들도록 시계를 멈춘다.
  beforeEach(() => {
    stoppedAt ??= realNow()
    clockOffset += 5 * 60_000
    publish([FIRST])
  })

  /** 로그인하지 않고 인가를 요청한다. 문서가 있는 클라이언트면 로그인 화면으로 보낸다(302). */
  async function strangerStatus(clientId: string, address: string) {
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: FIRST,
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
    })
    const response = await call(`/oauth2/authorize?${query.toString()}`, {
      headers: { 'cf-connecting-ip': address },
    })
    return response.status
  }

  it('leave room for an approved client when they come from everywhere', async () => {
    const { cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    for (let i = 0; i < 130; i += 1) {
      await strangerStatus(
        `https://host-${i % 10}.example/${i}`,
        `203.0.113.${i}`
      )
    }

    const next = await authorize(cookie, FIRST)
    expect(next.searchParams.get('code')).toBeTruthy()
  })

  it('leave room for an approved client on the same host', async () => {
    const { cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    for (let i = 0; i < 40; i += 1) {
      await strangerStatus(`https://client.example/${i}`, `203.0.113.${i}`)
    }

    const next = await authorize(cookie, FIRST)
    expect(next.searchParams.get('code')).toBeTruthy()
  })

  // 승인된 클라이언트의 client_id도 공개된 값이다. 그 이름으로 요청을 퍼부어도 막히면 안 된다.
  it('cannot block an approved client by sending its own client_id', async () => {
    const { cookie } = await signInTestUser('LEAD')
    await allow(cookie, await authorize(cookie, FIRST))

    for (let i = 0; i < 60; i += 1) {
      await strangerStatus(CLIENT_ID, `203.0.113.${i}`)
    }

    const next = await authorize(cookie, FIRST)
    expect(next.searchParams.get('code')).toBeTruthy()
  })

  // 지어낸 주소는 표적 호스트의 이름으로도 보낼 수 있다. 한 사람이 그 호스트의 첫 연결을 막으면 안 된다.
  it('cannot block the first connection to a host from one address', async () => {
    const clientId = 'https://first.example/oauth/metadata.json'
    publish([FIRST], clientId)
    for (let i = 0; i < 60; i += 1) {
      await strangerStatus(`https://first.example/junk-${i}`, '203.0.113.1')
    }
    expect(await strangerStatus(clientId, '203.0.113.2')).toBe(302)
  })

  // 모임에서 여러 명이 같은 앱을 한꺼번에 처음 연결하는 경우다. 같은 와이파이라 주소도 같다.
  it('lets a group connect the same new client at once', async () => {
    const clientId = 'https://group.example/oauth/metadata.json'
    publish([FIRST], clientId)
    const statuses: number[] = []
    for (let i = 0; i < 60; i += 1) {
      statuses.push(await strangerStatus(clientId, '203.0.113.1'))
    }
    expect(new Set(statuses)).toEqual(new Set([302]))
  })

  it('cannot keep others from connecting a new client from one address', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 60; i += 1) {
      statuses.push(
        await strangerStatus(
          `https://host-${i % 10}.example/${i}`,
          '203.0.113.1'
        )
      )
    }
    expect(statuses.at(-1)).toBe(429)
    expect(
      await strangerStatus('https://other.example/new', '203.0.113.2')
    ).not.toBe(429)
  })
})
