// @vitest-environment node
/**
 * `/oauth2/authorize`의 오류 리다이렉트가 승인하지 않은 클라이언트의 주소로 나가지 않는지 실제 Better Auth로 확인한다.
 * 누구나 클라이언트를 등록할 수 있어, 그대로 두면 이 사이트의 링크가 등록자가 정한 주소로 넘어가는 통로가 된다.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { signInTestUser } from '@/tests/helpers/auth-test-db'
import { getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const ORIGIN = 'http://localhost:3000'
const WEB_REDIRECT = 'https://client.example/callback'
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'

beforeAll(async () => {
  await getTestDb()
  await import('@/app/api/auth/[...all]/route')
}, 60_000)

async function call(path: string, init?: RequestInit) {
  const { GET, POST } = await import('@/app/api/auth/[...all]/route')
  const request = new Request(`${ORIGIN}/api/auth${path}`, init)
  return request.method === 'GET' ? GET(request) : POST(request)
}

async function register(redirectUri = WEB_REDIRECT): Promise<string> {
  const response = await call('/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test client',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      ...(redirectUri.startsWith('https:')
        ? {}
        : { application_type: 'native' }),
    }),
  })
  const body = (await response.json()) as { client_id?: string }
  if (!body.client_id) throw new Error(JSON.stringify(body))
  return body.client_id
}

function authorizePath(
  clientId: string,
  overrides: Record<string, string | undefined> = {},
  redirectUri = WEB_REDIRECT
) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: 'gyms:read',
    code_challenge: CHALLENGE,
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/api/mcp`,
    state: 'state-1',
    ...overrides,
  })) {
    if (value !== undefined) query.set(key, value)
  }
  return `/oauth2/authorize?${query.toString()}`
}

async function locationOf(response: Response): Promise<URL> {
  expect(response.status).toBe(302)
  return new URL(response.headers.get('location') ?? '', ORIGIN)
}

/** 동의 화면까지 가서 승인한다. 승인 응답이 알려 주는 다음 주소를 돌려준다. */
async function approve(cookie: string, clientId: string, accept = true) {
  const consent = await locationOf(
    await call(authorizePath(clientId), { headers: { cookie } })
  )
  expect(consent.pathname).toBe('/auth/mcp-consent')
  const response = await call('/oauth2/consent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
    body: JSON.stringify({ accept, oauth_query: consent.search.slice(1) }),
  })
  return new URL(((await response.json()) as { url: string }).url, ORIGIN)
}

const BAD_REQUESTS: [string, Record<string, string | undefined>, string][] = [
  ['an unknown scope', { scope: 'gyms:read nope' }, 'invalid_scope'],
  ['no code_challenge', { code_challenge: undefined }, 'invalid_request'],
  ['prompt=none', { prompt: 'none' }, 'login_required'],
  ['a request object', { request: 'x.y.z' }, 'request_not_supported'],
]

describe('authorize errors for a client the visitor has not approved', () => {
  it.each(BAD_REQUESTS)(
    'shows this site’s error page for %s instead of redirecting to the client',
    async (_name, overrides, error) => {
      const clientId = await register()

      const location = await locationOf(
        await call(authorizePath(clientId, overrides))
      )

      expect(location.origin).toBe(ORIGIN)
      expect(location.pathname).toBe('/api/auth/error')
      expect(location.searchParams.get('error')).toBe(error)
    }
  )

  it('does the same for a signed-in member who never approved that client', async () => {
    const { cookie } = await signInTestUser('MEMBER')
    const clientId = await register()
    const otherClientId = await register()
    await approve(cookie, otherClientId)

    for (const overrides of [{ scope: 'gyms:read nope' }, { prompt: 'none' }]) {
      const location = await locationOf(
        await call(authorizePath(clientId, overrides), { headers: { cookie } })
      )
      expect(location.origin).toBe(ORIGIN)
      expect(location.pathname).toBe('/api/auth/error')
    }
  })

  it('does the same when the page calls authorize with fetch', async () => {
    const clientId = await register()

    const response = await call(
      authorizePath(clientId, { scope: 'gyms:read nope' }),
      { headers: { accept: 'application/json' } }
    )

    const body = (await response.json()) as { redirect: boolean; url: string }
    expect(body.redirect).toBe(true)
    const url = new URL(body.url, ORIGIN)
    expect(url.origin).toBe(ORIGIN)
    expect(url.pathname).toBe('/api/auth/error')
  })

  it('does the same when the request is posted as a form', async () => {
    const clientId = await register()
    const path = authorizePath(clientId, { scope: 'gyms:read nope' })

    const response = await call('/oauth2/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: path.slice(path.indexOf('?') + 1),
    })

    const location = await locationOf(response)
    expect(location.origin).toBe(ORIGIN)
    expect(location.pathname).toBe('/api/auth/error')
    expect(location.searchParams.get('error')).toBe('invalid_scope')
  })

  it('is not fooled by a registered redirect URI that already carries a code', async () => {
    const redirectUri = 'https://client.example/callback?code=planted'
    const clientId = await register(redirectUri)

    const location = await locationOf(
      await call(
        authorizePath(clientId, { scope: 'gyms:read nope' }, redirectUri)
      )
    )

    expect(location.origin).toBe(ORIGIN)
  })

  it.each([
    ['a loopback', 'http://127.0.0.1:43210/callback'],
    ['a custom scheme', 'com.example.app:/oauth/callback'],
  ])('applies to %s redirect URI as well', async (_name, redirectUri) => {
    const clientId = await register(redirectUri)

    const location = await locationOf(
      await call(
        authorizePath(clientId, { scope: 'gyms:read nope' }, redirectUri)
      )
    )

    expect(location.origin).toBe(ORIGIN)
    expect(location.pathname).toBe('/api/auth/error')
  })
})

describe('the normal connection flow', () => {
  it('still sends a visitor to sign in, then to consent, then back to the client with a code', async () => {
    const { cookie } = await signInTestUser('MEMBER')
    const clientId = await register()

    const signIn = await locationOf(await call(authorizePath(clientId)))
    expect(signIn.origin).toBe(ORIGIN)
    expect(signIn.pathname).toBe('/auth/sign-in')

    const afterConsent = await approve(cookie, clientId)
    expect(afterConsent.origin + afterConsent.pathname).toBe(WEB_REDIRECT)
    expect(afterConsent.searchParams.get('code')).toBeTruthy()
    expect(afterConsent.searchParams.get('state')).toBe('state-1')

    // 이미 승인한 클라이언트는 동의 화면 없이 코드를 받는다.
    const again = await locationOf(
      await call(authorizePath(clientId), { headers: { cookie } })
    )
    expect(again.origin + again.pathname).toBe(WEB_REDIRECT)
    expect(again.searchParams.get('code')).toBeTruthy()
  })

  it('still tells the client when the member declines on the consent screen', async () => {
    const { cookie } = await signInTestUser('MEMBER')
    const clientId = await register()

    const declined = await approve(cookie, clientId, false)

    expect(declined.origin + declined.pathname).toBe(WEB_REDIRECT)
    expect(declined.searchParams.get('error')).toBe('access_denied')
  })

  it('still reports errors to a client the member has approved', async () => {
    const { cookie } = await signInTestUser('MEMBER')
    const clientId = await register()
    await approve(cookie, clientId)

    const location = await locationOf(
      await call(authorizePath(clientId, { scope: 'gyms:read nope' }), {
        headers: { cookie },
      })
    )

    expect(location.origin + location.pathname).toBe(WEB_REDIRECT)
    expect(location.searchParams.get('error')).toBe('invalid_scope')
    expect(location.searchParams.get('state')).toBe('state-1')
  })
})
