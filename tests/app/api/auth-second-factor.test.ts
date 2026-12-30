// @vitest-environment node
/**
 * 최고관리자의 소셜 로그인을 훔친 사람이 2차 인증 없이 얻는 것이 없는지, 실제 Better Auth와 D1로 확인한다. 화면을
 * 거치지 않는 인증 엔드포인트와 서버 액션도 함께 본다.
 */
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createOTP } from '@better-auth/utils/otp'
import { base32 } from '@better-auth/utils/base32'
import { authSessions } from '@/db/schema/auth-sessions'
import { passkeys } from '@/db/schema/authenticators'
import type { Role } from '@/db/schema/users'
import { signInTestUser } from '@/tests/helpers/auth-test-db'
import { getTestDb } from '@/tests/helpers/d1-test-db'
import { registerPasskey } from '@/tests/lib/server/second-factor/fixtures'

const browser = vi.hoisted(() => ({ cookie: '' }))

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ cookie: browser.cookie })),
  cookies: () => Promise.resolve({ get: () => undefined }),
}))
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (href: string) => {
    throw new Error(`REDIRECT ${href}`)
  },
  forbidden: () => {
    throw new Error('FORBIDDEN')
  },
}))

import {
  finishPasskeyCheck,
  startPasskeyCheck,
  submitCode,
} from '@/app/(admin)/auth/second-factor/actions'
import { getUserRole } from '@/lib/server/fetcher/admin/get-user-role'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { purposes, SIGN_IN } from '@/lib/server/second-factor/purpose'
import { saveGrant, takeGrant } from '@/lib/server/second-factor/store'
import {
  beginTotpSetup,
  finishTotpSetup,
} from '@/lib/server/second-factor/totp'

const ORIGIN = 'http://localhost:3000'
const WEB_REDIRECT = 'https://client.example/callback'

beforeAll(async () => {
  await getTestDb()
  await import('@/app/api/auth/[...all]/route')
}, 60_000)

async function call(path: string, init?: RequestInit) {
  const { GET, POST } = await import('@/app/api/auth/[...all]/route')
  const request = new Request(`${ORIGIN}/api/auth${path}`, init)
  return request.method === 'GET' ? GET(request) : POST(request)
}

const post = (body: unknown, cookie = browser.cookie): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
  body: JSON.stringify(body),
})

/** 소셜 로그인만 마친 상태. 이후의 요청은 이 사람의 브라우저에서 온다. */
async function signIn(role: Role) {
  const user = await signInTestUser(role)
  browser.cookie = user.cookie
  const { db } = await getTestDb()
  const [session] = await db
    .select({ id: authSessions.id })
    .from(authSessions)
    .where(eq(authSessions.userId, user.userId))
  return { ...user, sessionId: session!.id }
}

async function verifySession(sessionId: string) {
  const { db } = await getTestDb()
  await db
    .update(authSessions)
    .set({ secondFactorAt: new Date() })
    .where(eq(authSessions.id, sessionId))
}

const passkeysOf = async (userId: string) =>
  (await getTestDb()).db
    .select({ id: passkeys.id })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))

describe('a super admin who only passed the social sign-in', () => {
  it('has no role on the web and is sent to the check', async () => {
    const { userId, sessionId } = await signIn('SUPER_ADMIN')

    expect(await getUserRole(userId)).toBe('UNVERIFIED')
    await expect(requirePermission('get', 'membersPage')).rejects.toThrow(
      'REDIRECT /auth/second-factor?next=%2Fadmin'
    )

    await verifySession(sessionId)
    expect(await getUserRole(userId)).toBe('SUPER_ADMIN')
    await expect(requirePermission('get', 'membersPage')).resolves.toBeTruthy()
  })

  it('must check every sign-in, not once per account', async () => {
    const { userId, sessionId } = await signIn('SUPER_ADMIN')
    await verifySession(sessionId)
    const context = await (await (await import('@/auth')).getAuth()).$context
    const { makeSignature } = await import('better-auth/crypto')
    const second = await context.internalAdapter.createSession(userId)
    const signature = await makeSignature(second.token, context.secret)
    browser.cookie = `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${second.token}.${signature}`)}`

    expect(await getUserRole(userId)).toBe('UNVERIFIED')
  })

  it('does not change anything for a LEAD', async () => {
    const { userId } = await signIn('LEAD')
    expect(await getUserRole(userId)).toBe('LEAD')
    await expect(requirePermission('get', 'membersPage')).resolves.toBeTruthy()
  })
})

describe('checking on the website', () => {
  it('opens the admin pages with a passkey', async () => {
    const { userId } = await signIn('SUPER_ADMIN')
    const authenticator = await registerPasskey(userId)

    const options = await startPasskeyCheck(SIGN_IN)
    if (typeof options === 'string') throw new Error(options)
    const response = authenticator.respond({ challenge: options.challenge })

    expect(await finishPasskeyCheck(SIGN_IN, response)).toBe('ok')
    expect(await getUserRole(userId)).toBe('SUPER_ADMIN')
  })

  it('opens the admin pages with an authenticator code, used once', async () => {
    const { userId } = await signIn('SUPER_ADMIN')
    const { secret } = await beginTotpSetup(userId, 'me@example.com')
    const otp = createOTP(base32.decode(secret))
    const step = Math.floor(Date.now() / 30_000)
    await finishTotpSetup(userId, await otp.hotp(step - 1))
    const code = await otp.hotp(step)

    expect(await submitCode(SIGN_IN, '000000x')).toBe('wrong')
    expect(await getUserRole(userId)).toBe('UNVERIFIED')
    expect(await submitCode(SIGN_IN, code)).toBe('ok')
    expect(await getUserRole(userId)).toBe('SUPER_ADMIN')
    expect(await submitCode(purposes.deleteMember('x'), code)).toBe('used')
  })

  it('confirms only the action that was asked for', async () => {
    const { userId, sessionId } = await signIn('SUPER_ADMIN')
    const authenticator = await registerPasskey(userId)
    const asked = purposes.deleteMember('a')
    const options = await startPasskeyCheck(asked)
    if (typeof options === 'string') throw new Error(options)
    const response = authenticator.respond({ challenge: options.challenge })

    expect(await finishPasskeyCheck(purposes.deleteMember('b'), response)).toBe(
      'failed'
    )
    expect(await finishPasskeyCheck(asked, response)).toBe('ok')
    // 동작 확인은 로그인 확인을 대신하지 않는다.
    expect(await getUserRole(userId)).toBe('UNVERIFIED')
    expect(await takeGrant(sessionId, asked)).toBe(true)
  })

  it('says so when there is no passkey, and ignores everyone else', async () => {
    await signIn('SUPER_ADMIN')
    expect(await startPasskeyCheck(SIGN_IN)).toBe('noPasskey')

    const lead = await signIn('LEAD')
    await registerPasskey(lead.userId)
    expect(await startPasskeyCheck(SIGN_IN)).toBe('failed')
    expect(await submitCode(SIGN_IN, '123456')).toBe('failed')
    browser.cookie = ''
    expect(await startPasskeyCheck(SIGN_IN)).toBe('failed')
  })

  it('refuses values that are not text', async () => {
    await signIn('SUPER_ADMIN')
    expect(await submitCode({} as string, '123456')).toBe('failed')
    expect(await submitCode('x'.repeat(5000), '123456')).toBe('failed')
    expect(await submitCode(SIGN_IN, { a: 1 } as unknown as string)).toBe(
      'wrong'
    )
  })
})

describe('signing in with a passkey', () => {
  async function signInWithPasskey(userVerified: boolean) {
    const { userId } = await signInTestUser('SUPER_ADMIN')
    const authenticator = await registerPasskey(userId)
    const started = await call('/passkey/generate-authenticate-options')
    const { challenge } = (await started.json()) as { challenge: string }
    const response = await call(
      '/passkey/verify-authentication',
      post(
        { response: authenticator.respond({ challenge, userVerified }) },
        started.headers.getSetCookie().join('; ')
      )
    )
    expect(response.status).toBe(200)
    browser.cookie = response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ')
    return getUserRole(userId)
  }

  it('counts as both factors when the device verified the person', async () => {
    expect(await signInWithPasskey(true)).toBe('SUPER_ADMIN')
  })

  it('still asks when the device did not verify the person', async () => {
    expect(await signInWithPasskey(false)).toBe('UNVERIFIED')
  })
})

describe('changing the passkeys of a super admin', () => {
  it('cannot add one without confirming, before or after the sign-in check', async () => {
    const { userId, sessionId } = await signIn('SUPER_ADMIN')
    await registerPasskey(userId)
    const add = () =>
      call('/passkey/verify-registration', post({ response: {} }))

    expect((await add()).status).toBe(403)
    // 확인을 받아 두었어도 로그인 확인을 마치지 않은 세션은 쓸 수 없다.
    await saveGrant(sessionId, purposes.addPasskey())
    expect((await add()).status).toBe(403)

    await verifySession(sessionId)
    expect(await (await add()).json()).not.toMatchObject({
      code: 'SECOND_FACTOR_REQUIRED',
    })
    expect(await (await add()).json()).toMatchObject({
      code: 'SECOND_FACTOR_REQUIRED',
    })
  })

  it('cannot delete one without confirming, and never the last one', async () => {
    const { userId, sessionId } = await signIn('SUPER_ADMIN')
    await verifySession(sessionId)
    await registerPasskey(userId)
    await registerPasskey(userId)
    const [first, second] = await passkeysOf(userId)
    const remove = (id: string) => call('/passkey/delete-passkey', post({ id }))

    expect((await remove(first!.id)).status).toBe(403)
    await saveGrant(sessionId, purposes.deletePasskey(second!.id))
    expect((await remove(first!.id)).status).toBe(403)
    expect(await passkeysOf(userId)).toHaveLength(2)

    await saveGrant(sessionId, purposes.deletePasskey(first!.id))
    expect((await remove(first!.id)).status).toBe(200)

    await saveGrant(sessionId, purposes.deletePasskey(second!.id))
    expect((await remove(second!.id)).status).toBe(409)
    expect(await passkeysOf(userId)).toHaveLength(1)
  })

  it('leaves everyone else as before', async () => {
    const { userId } = await signIn('LEAD')
    await registerPasskey(userId)
    const [only] = await passkeysOf(userId)
    expect(
      (await call('/passkey/delete-passkey', post({ id: only!.id }))).status
    ).toBe(200)
  })
})

describe('connecting an AI client', () => {
  async function registerClient() {
    const response = await call(
      '/oauth2/register',
      post({
        client_name: 'Test client',
        redirect_uris: [WEB_REDIRECT],
        token_endpoint_auth_method: 'none',
      })
    )
    return ((await response.json()) as { client_id: string }).client_id
  }
  const authorize = async (clientId: string) => {
    const response = await call(
      `/oauth2/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: WEB_REDIRECT,
        scope: 'gyms:read',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        resource: `${ORIGIN}/api/mcp`,
        state: 'state-1',
      })}`,
      { headers: { cookie: browser.cookie } }
    )
    return new URL(response.headers.get('location')!, ORIGIN)
  }
  const consent = (screen: URL) =>
    call(
      '/oauth2/consent',
      post({ accept: true, oauth_query: screen.search.slice(1) })
    )

  it('needs the check for a new client and for one approved before', async () => {
    const { sessionId } = await signIn('SUPER_ADMIN')
    const clientId = await registerClient()
    const screen = await authorize(clientId)
    expect(screen.pathname).toBe('/auth/mcp-consent')
    expect((await consent(screen)).status).toBe(403)

    await verifySession(sessionId)
    expect((await consent(screen)).status).toBe(200)
    expect((await authorize(clientId)).origin).toBe(
      new URL(WEB_REDIRECT).origin
    )

    // 다음 로그인에서 확인하기 전이면 승인해 둔 클라이언트에도 코드를 내주지 않는다.
    const { db } = await getTestDb()
    await db
      .update(authSessions)
      .set({ secondFactorAt: null })
      .where(eq(authSessions.id, sessionId))
    const pending = await authorize(clientId)
    expect(pending.origin + pending.pathname).toBe(
      `${ORIGIN}/auth/second-factor`
    )
    const next = new URL(pending.searchParams.get('next')!, ORIGIN)
    expect(next.pathname).toBe('/api/auth/oauth2/authorize')
    expect(next.searchParams.get('client_id')).toBe(clientId)
    expect(next.searchParams.get('state')).toBe('state-1')
  })
})
