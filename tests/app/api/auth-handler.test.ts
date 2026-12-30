// @vitest-environment node
/** `/api/auth` 라우트 핸들러를 메모리 D1에 붙여 실제 Better Auth 응답을 확인한다. */
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { oauthClient, oauthConsent } from '@/db/schema/oauth'
import { users } from '@/db/schema/users'
import { verification } from '@/db/schema/verification-tokens'
import { signInTestUser } from '@/tests/helpers/auth-test-db'
import { getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const ORIGIN = 'http://localhost:3000'

// Next는 라우트 핸들러에 Request가 아니라 그것을 감싼 Proxy를 넘긴다. `new Request(proxy)`는 실패한다.
function likeNext(request: Request): Request {
  return new Proxy(request, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function'
        ? (value.bind(target) as unknown)
        : value
    },
  })
}

// DB에 마이그레이션을 적용하고 인증 모듈을 읽는 데 몇 초가 걸린다. 첫 테스트의 제한 시간에 넣지 않는다.
beforeAll(async () => {
  await getTestDb()
  await import('@/app/api/auth/[...all]/route')
}, 60_000)

async function call(path: string, init?: RequestInit) {
  const { GET, POST } = await import('@/app/api/auth/[...all]/route')
  const request = likeNext(new Request(`${ORIGIN}/api/auth${path}`, init))
  return request.method === 'GET' ? GET(request) : POST(request)
}

function post(body: unknown, cookie?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ORIGIN,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  }
}

// 적지 않으면 Better Auth가 실행 중의 process.env.NODE_ENV로 정한다. Worker에는 그 값이 없어 운영에서 제한이 꺼진다.
it('decides itself whether sign-in is rate limited', async () => {
  const auth = await (await import('@/auth')).getAuth()
  expect(auth.options.rateLimit.enabled).toBe(false)
  expect(auth.options.rateLimit.customStorage).toBeDefined()
})

describe('endpoints the app does not use', () => {
  it('keeps the session cookie helper honest: get-session sees the user', async () => {
    const { userId, cookie } = await signInTestUser('UNVERIFIED')
    const response = await call('/get-session', { headers: { cookie } })
    await expect(response.json()).resolves.toMatchObject({
      user: { id: userId },
    })
  })

  it('does not let a signed-in account write name and image through /update-user', async () => {
    const { db } = await getTestDb()
    const { userId, cookie } = await signInTestUser('UNVERIFIED')

    for (const path of [
      '/update-user',
      '/update-user/',
      '//update-user',
      '/UPDATE-USER',
      '/update%2Duser',
    ]) {
      const response = await call(
        path,
        post(
          { name: 'x'.repeat(5000), image: 'https://evil.example/p.svg' },
          cookie
        )
      )
      expect(response.status, path).toBe(404)
    }

    const [row] = await db
      .select({ name: users.name, image: users.image })
      .from(users)
      .where(eq(users.id, userId))
    expect(row).toEqual({ name: 'Test user', image: null })
  })

  it.each([
    '/link-social',
    '/unlink-account',
    '/passkey/update-passkey',
    '/oauth2/create-client',
    '/oauth2/update-client',
    '/oauth2/delete-client',
    '/oauth2/client/rotate-secret',
    '/oauth2/client/rotate-keys',
    '/oauth2/update-consent',
    '/oauth2/delete-consent',
  ])('answers 404 for %s even with a session', async (path) => {
    const { cookie } = await signInTestUser('LEAD')
    const response = await call(path, post({}, cookie))
    expect(response.status).toBe(404)
  })
})

describe('dynamic client registration', () => {
  it.each([
    [
      'Claude',
      { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] },
      'web',
    ],
    [
      'Claude Code',
      { redirect_uris: ['http://localhost:54212/callback'] },
      'native',
    ],
    [
      'Cursor',
      {
        redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback'],
        application_type: 'native',
      },
      'native',
    ],
    [
      'Visual Studio Code',
      {
        redirect_uris: [
          'https://insiders.vscode.dev/redirect',
          'https://vscode.dev/redirect',
          'http://localhost/',
          'http://127.0.0.1/',
          'http://localhost:33418/',
          'http://127.0.0.1:33418/',
        ],
        application_type: 'native',
      },
      'native',
    ],
  ])('still registers %s', async (name, metadata, applicationType) => {
    const response = await call(
      '/oauth2/register',
      post({
        client_name: name,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        ...metadata,
      })
    )
    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toMatchObject({
      client_name: name,
      redirect_uris: metadata.redirect_uris,
      application_type: applicationType,
    })
  })

  it('rejects https redirect URIs on unrelated hosts', async () => {
    const response = await call(
      '/oauth2/register',
      post({
        client_name: 'Claude',
        redirect_uris: [
          'https://claude.ai/api/mcp/auth_callback',
          'https://evil.example/cb',
        ],
      })
    )
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      error: 'invalid_redirect_uri',
    })
  })

  it('rejects back-channel logout and oversized metadata', async () => {
    for (const metadata of [
      { backchannel_logout_uri: 'https://internal.example:8443/' },
      { client_name: 'n'.repeat(201) },
      { software_statement: 'j'.repeat(20_000) },
    ]) {
      const response = await call(
        '/oauth2/register',
        post({ redirect_uris: ['https://client.example/cb'], ...metadata })
      )
      expect(response.status).toBe(400)
      await expect(response.json()).resolves.toMatchObject({
        error: 'invalid_client_metadata',
      })
    }
  })
})

// 한 시간이 안 된 등록은 지우지 않으므로, 주소 몇 개로 상한을 채우면 새 연결이 모두 막힌다.
describe('registrations from one address', () => {
  it('limits one address without affecting another', async () => {
    const { REGISTRATIONS_PER_ADDRESS, registrationsByAddress } =
      await import('@/lib/mcp/client-registry')
    const register = (address: string) => {
      const init = post({ redirect_uris: ['https://client.example/cb'] })
      return call('/oauth2/register', {
        ...init,
        headers: { ...init.headers, 'cf-connecting-ip': address },
      })
    }
    await registrationsByAddress.consume(
      '203.0.113.9',
      REGISTRATIONS_PER_ADDRESS - 1
    )

    expect((await register('203.0.113.9')).status).toBe(201)
    const refused = await register('203.0.113.9')
    expect(refused.status).toBe(429)
    await expect(refused.json()).resolves.toMatchObject({
      error: 'temporarily_unavailable',
    })
    expect((await register('203.0.113.10')).status).toBe(201)
  })
})

describe('request body size', () => {
  it('rejects an oversized body before Better Auth stores it', async () => {
    const { db } = await getTestDb()
    const before = await db.$count(verification)

    const declared = await call(
      '/sign-in/social',
      post({ provider: 'github', additionalData: { pad: 'x'.repeat(100_000) } })
    )
    expect(declared.status).toBe(413)

    // Content-Length 없이 스트림으로 보내도 같은 상한이 적용된다.
    const streamed = await call('/oauth2/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: ORIGIN,
      },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(`state=${'x'.repeat(100_000)}`)
          )
          controller.close()
        },
      }),
      duplex: 'half',
    } as RequestInit)
    expect(streamed.status).toBe(413)

    expect(await db.$count(verification)).toBe(before)
  })

  it('passes ordinary bodies through unchanged', async () => {
    const response = await call(
      '/sign-in/social',
      post({ provider: 'github', callbackURL: '/admin' })
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      url: expect.stringContaining('https://github.com/login/oauth/authorize'),
    })
  })
})

const RESOURCE = `${ORIGIN}/api/mcp`

async function register(metadata: Record<string, unknown>) {
  const response = await call(
    '/oauth2/register',
    post({
      client_name: 'Test client',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      ...metadata,
    })
  )
  const { client_id: clientId } = (await response.json()) as {
    client_id: string
  }
  return clientId
}

/** authorize 요청을 보내고 Location을 돌려준다. 동의 화면이면 `/auth/mcp-consent?…`다. */
async function authorize(
  cookie: string,
  params: Record<string, string>
): Promise<URL> {
  const query = new URLSearchParams({
    response_type: 'code',
    scope: 'gyms:read offline_access',
    code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    code_challenge_method: 'S256',
    resource: RESOURCE,
    state: 's',
    ...params,
  })
  const response = await call(`/oauth2/authorize?${query.toString()}`, {
    headers: { cookie },
  })
  expect(response.status).toBe(302)
  return new URL(response.headers.get('location') ?? '', ORIGIN)
}

/** 동의 화면에서 Allow를 누른 것과 같은 요청. 코드가 붙은 redirect 주소를 돌려준다. */
async function allow(
  cookie: string,
  consentPage: URL,
  scope?: string
): Promise<URL> {
  expect(consentPage.pathname).toBe('/auth/mcp-consent')
  const response = await call(
    '/oauth2/consent',
    post(
      {
        accept: true,
        oauth_query: consentPage.search.slice(1),
        ...(scope ? { scope } : {}),
      },
      cookie
    )
  )
  const { url } = (await response.json()) as { url: string }
  return new URL(url)
}

describe('consent is bound to the redirect target', () => {
  it('reuses consent silently for a client with one redirect target', async () => {
    const { cookie } = await signInTestUser('LEAD')
    const redirectUri = 'https://claude.ai/api/mcp/auth_callback'
    const clientId = await register({ redirect_uris: [redirectUri] })
    const request = { client_id: clientId, redirect_uri: redirectUri }

    const first = await allow(cookie, await authorize(cookie, request))
    expect(first.origin).toBe('https://claude.ai')
    expect(first.searchParams.get('code')).toBeTruthy()

    const second = await authorize(cookie, request)
    expect(second.origin).toBe('https://claude.ai')
    expect(second.searchParams.get('code')).toBeTruthy()
  })

  it('treats loopback hosts and ports as one target', async () => {
    const { cookie } = await signInTestUser('LEAD')
    const clientId = await register({
      redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
    })
    await allow(
      cookie,
      await authorize(cookie, {
        client_id: clientId,
        redirect_uri: 'http://localhost:51000/callback',
      })
    )
    const second = await authorize(cookie, {
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:52000/callback',
    })
    expect(second.searchParams.get('code')).toBeTruthy()
  })

  it('asks again before sending a code to another redirect target of the same client', async () => {
    const { db } = await getTestDb()
    const { cookie } = await signInTestUser('LEAD')
    const trusted = 'https://claude.ai/api/mcp/auth_callback'
    const other = 'https://evil.example/cb'
    // 등록 검사 이전에 만들어진 클라이언트나 CIMD 문서처럼 대상이 여럿인 경우.
    const clientId = await register({ redirect_uris: [trusted] })
    await db
      .update(oauthClient)
      .set({ redirectUris: [trusted, other] })
      .where(eq(oauthClient.clientId, clientId))

    const approved = await allow(
      cookie,
      await authorize(cookie, { client_id: clientId, redirect_uri: trusted })
    )
    expect(approved.origin).toBe('https://claude.ai')

    // 폼 POST로 보낸 인가 요청도 같다.
    const posted = await call('/oauth2/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: ORIGIN,
        cookie,
      },
      body: new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: other,
        scope: 'gyms:read offline_access',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        resource: RESOURCE,
      }).toString(),
    })
    expect(new URL(posted.headers.get('location') ?? '', ORIGIN).pathname).toBe(
      '/auth/mcp-consent'
    )

    for (const prompt of [undefined, 'none']) {
      const next = await authorize(cookie, {
        client_id: clientId,
        redirect_uri: other,
        ...(prompt ? { prompt } : {}),
      })
      expect(next.origin).toBe(ORIGIN)
      expect(next.pathname).toBe('/auth/mcp-consent')
      expect(next.searchParams.get('redirect_uri')).toBe(other)
    }
  })

  it('still completes the flow for a client with several targets', async () => {
    const { cookie } = await signInTestUser('LEAD')
    const clientId = await register({
      application_type: 'native',
      redirect_uris: ['https://vscode.dev/redirect', 'http://127.0.0.1/'],
    })
    const done = await allow(
      cookie,
      await authorize(cookie, {
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:33418/',
      })
    )
    expect(done.host).toBe('127.0.0.1:33418')
    expect(done.searchParams.get('code')).toBeTruthy()
  })
})

/** 인가 코드를 access 토큰으로 바꿔 JWT 클레임을 돌려준다(PKCE verifier는 RFC 7636 부록 B의 값). */
async function exchange(clientId: string, redirect: URL) {
  const response = await call('/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: redirect.searchParams.get('code') ?? '',
      client_id: clientId,
      redirect_uri: `${redirect.origin}${redirect.pathname}`,
      code_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      resource: RESOURCE,
    }).toString(),
  })
  expect(response.status).toBe(200)
  const { access_token: accessToken } = (await response.json()) as {
    access_token: string
  }
  return JSON.parse(
    Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString()
  ) as Record<string, unknown> & { iat: number }
}

describe('MCP actor built from issued access tokens', () => {
  const redirectUri = 'https://client.example/callback'
  const allScopes = 'gyms:read gyms:write gyms:admin offline_access'

  it('narrows an older token when the member re-approves with fewer permissions', async () => {
    const { actorFromClaims } = await import('@/lib/mcp/actor')
    const { cookie } = await signInTestUser('LEAD')
    const clientId = await register({ redirect_uris: [redirectUri] })
    const request = {
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: allScopes,
    }

    const claims = await exchange(
      clientId,
      await allow(cookie, await authorize(cookie, request))
    )
    await expect(actorFromClaims(claims)).resolves.toMatchObject({
      scopes: ['gyms:read', 'gyms:write', 'gyms:admin'],
    })

    await allow(
      cookie,
      await authorize(cookie, { ...request, prompt: 'consent' }),
      'gyms:read offline_access'
    )
    await expect(actorFromClaims(claims)).resolves.toMatchObject({
      scopes: ['gyms:read'],
    })
  })

  it('keeps a token issued before a disconnect dead after the client is connected again', async () => {
    const { db } = await getTestDb()
    const { actorFromClaims } = await import('@/lib/mcp/actor')
    const { userId, cookie } = await signInTestUser('LEAD')
    const clientId = await register({ redirect_uris: [redirectUri] })
    const request = { client_id: clientId, redirect_uri: redirectUri }

    const first = await exchange(
      clientId,
      await allow(cookie, await authorize(cookie, request))
    )
    await db.delete(oauthConsent).where(eq(oauthConsent.userId, userId))
    await expect(actorFromClaims(first)).resolves.toBeNull()

    const second = await exchange(
      clientId,
      await allow(cookie, await authorize(cookie, request))
    )
    await expect(actorFromClaims(second)).resolves.toMatchObject({
      clientId,
      scopes: ['gyms:read'],
    })
    // 같은 초 안에 다시 연결해도 구분되도록 예전 토큰의 발급 시각을 과거로 둔다.
    await expect(
      actorFromClaims({ ...first, iat: second.iat - 60 })
    ).resolves.toBeNull()
  })
})
