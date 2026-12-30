/** 인증·OAuth 흐름을 실제 D1에서 검증할 때 쓰는 로그인 도우미. */
import * as usersSchema from '@/db/schema/users'
import { getTestDb } from '@/tests/helpers/d1-test-db'

/** 사용자와 로그인 세션을 만들고, Better Auth가 받는 서명된 세션 쿠키를 돌려준다. */
export async function signInTestUser(role: usersSchema.Role) {
  const { db } = await getTestDb()
  const { getAuth } = await import('@/auth')
  const { makeSignature } = await import('better-auth/crypto')
  const [user] = await db
    .insert(usersSchema.users)
    .values({
      name: 'Test user',
      email: `${crypto.randomUUID()}@example.com`,
      ...usersSchema.storedRole(role),
    })
    .returning({ id: usersSchema.users.id })
  if (!user) throw new Error('Could not create the test user')
  const context = await (await getAuth()).$context
  const session = await context.internalAdapter.createSession(user.id)
  const signature = await makeSignature(session.token, context.secret)
  return {
    userId: user.id,
    cookie: `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${signature}`)}`,
  }
}
