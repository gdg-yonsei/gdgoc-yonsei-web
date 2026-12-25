// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { signInTestUser } from '@/tests/helpers/auth-test-db'
import { getTestDb } from '@/tests/helpers/d1-test-db'

const next = vi.hoisted(() => ({
  headers: vi.fn(),
  cookies: vi.fn(),
  set: vi.fn(),
}))
vi.mock('next/headers', () => ({
  headers: next.headers,
  cookies: next.cookies,
}))
vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.clearAllMocks()
  next.headers.mockResolvedValue(new Headers())
  next.cookies.mockResolvedValue({ set: next.set })
})

async function signOut() {
  const { getAuth } = await import('@/auth')
  const { cookie } = await signInTestUser('MEMBER')
  return (await getAuth()).api.signOut({ headers: new Headers({ cookie }) })
}

it('passes cookies from a direct call on to the Server Action response', async () => {
  await signOut()
  expect(next.set).toHaveBeenCalledWith(
    expect.stringContaining('session_token'),
    '',
    expect.objectContaining({ maxAge: 0, httpOnly: true, path: '/' })
  )
}, 30_000)

it('still answers while rendering and outside a request', async () => {
  next.set.mockImplementation(() => {
    throw new Error('Cookies can only be modified in a Server Action')
  })
  await expect(signOut()).resolves.toEqual({ success: true })

  next.cookies.mockRejectedValue(
    new Error('`cookies` was called outside a request scope.')
  )
  await expect(signOut()).resolves.toEqual({ success: true })
})

it('leaves responses of /api/auth alone', async () => {
  const { POST } = await import('@/app/api/auth/[...all]/route')
  const { cookie } = await signInTestUser('MEMBER')
  const response = await POST(
    new Request('http://localhost:3000/api/auth/sign-out', {
      method: 'POST',
      headers: { cookie, origin: 'http://localhost:3000' },
    })
  )
  expect(response.headers.get('set-cookie')).toContain('session_token')
  expect(next.set).not.toHaveBeenCalled()
})

// RSC 렌더링은 쿠키를 쓸 수 없다. 그때 DB의 만료만 늘리면 쿠키와 어긋난다.
it.each([
  ['rendering', { RSC: '1' }, false],
  ['a Server Action', { RSC: '1', 'next-action': 'id' }, true],
])(
  'extends an old session only where cookies can be written: %s',
  async (_, sent, extended) => {
    const { getAuth } = await import('@/auth')
    const { db } = await getTestDb()
    const { authSessions } = await import('@/db/schema/auth-sessions')
    const { eq } = await import('drizzle-orm')
    const { userId, cookie } = await signInTestUser('MEMBER')
    const expiresAt = new Date(Date.now() + 2 * DAY)
    await db
      .update(authSessions)
      .set({ expiresAt })
      .where(eq(authSessions.userId, userId))

    next.headers.mockResolvedValue(new Headers(sent))
    await (await getAuth()).api.getSession({ headers: new Headers({ cookie }) })

    const [row] = await db
      .select({ expiresAt: authSessions.expiresAt })
      .from(authSessions)
      .where(eq(authSessions.userId, userId))
    expect(row!.expiresAt.getTime() > expiresAt.getTime() + DAY).toBe(extended)
  }
)
