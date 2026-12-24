/** `/api/auth` 라우트 핸들러를 메모리 Postgres에 붙여 실제 Better Auth 응답을 확인한다. */
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { users } from '@/db/schema/users'
import { getAuthTestDb, signInTestUser } from '@/tests/helpers/auth-test-db'

vi.mock('@/db', async () => ({ db: (await getAuthTestDb()).db }))

const ORIGIN = 'http://localhost:3000'

async function call(path: string, init?: RequestInit) {
  const { GET, POST } = await import('@/app/api/auth/[...all]/route')
  const request = new Request(`${ORIGIN}/api/auth${path}`, init)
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

describe('endpoints the app does not use', () => {
  it('keeps the session cookie helper honest: get-session sees the user', async () => {
    const { userId, cookie } = await signInTestUser('UNVERIFIED')
    const response = await call('/get-session', { headers: { cookie } })
    await expect(response.json()).resolves.toMatchObject({
      user: { id: userId },
    })
  })

  it('does not let a signed-in account write name and image through /update-user', async () => {
    const { db } = await getAuthTestDb()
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
