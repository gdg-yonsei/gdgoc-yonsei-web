/** 인증·OAuth 흐름을 실제 Postgres 문법으로 검증하는 메모리 DB. 모든 마이그레이션을 적용한다. */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import * as accountsSchema from '@/db/schema/accounts'
import * as authSessionsSchema from '@/db/schema/auth-sessions'
import * as authenticatorsSchema from '@/db/schema/authenticators'
import * as mcpAuditLogSchema from '@/db/schema/mcp-audit-log'
import * as oauthSchema from '@/db/schema/oauth'
import * as usersSchema from '@/db/schema/users'
import * as verificationTokensSchema from '@/db/schema/verification-tokens'

const MIGRATIONS_DIR = path.join(process.cwd(), 'drizzle')

/** 실행된 SQL 문. 테스트가 비우고 읽어 어떤 조회가 나갔는지 확인한다. */
export const queryLog: string[] = []

async function startDb() {
  const client = new PGlite()
  const files = (await readdir(MIGRATIONS_DIR)).filter((file) =>
    file.endsWith('.sql')
  )
  for (const file of files.sort()) {
    const content = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8')
    for (const statement of content.split('--> statement-breakpoint')) {
      if (statement.trim()) await client.exec(statement)
    }
  }
  return {
    client,
    db: drizzle(client, {
      logger: { logQuery: (query) => queryLog.push(query) },
      schema: {
        ...accountsSchema,
        ...authSessionsSchema,
        ...authenticatorsSchema,
        ...mcpAuditLogSchema,
        ...oauthSchema,
        ...usersSchema,
        ...verificationTokensSchema,
      },
    }),
  }
}

let shared: ReturnType<typeof startDb> | null = null

/**
 * 테스트 파일마다 한 번만 띄운다(WASM Postgres는 시작이 느리다).
 * `vi.mock('@/db')`에서 `db`로 넘겨 `@/auth`와 서비스 코드를 그대로 실행한다.
 */
export function getAuthTestDb() {
  shared ??= startDb()
  return shared
}

/** 사용자와 로그인 세션을 만들고, Better Auth가 받는 서명된 세션 쿠키를 돌려준다. */
export async function signInTestUser(role: usersSchema.Role) {
  const { db } = await getAuthTestDb()
  const { auth } = await import('@/auth')
  const { makeSignature } = await import('better-auth/crypto')
  const [user] = await db
    .insert(usersSchema.users)
    .values({
      name: 'Test user',
      email: `${crypto.randomUUID()}@example.com`,
      role,
    })
    .returning({ id: usersSchema.users.id })
  if (!user) throw new Error('Could not create the test user')
  const context = await auth.$context
  const session = await context.internalAdapter.createSession(user.id)
  const signature = await makeSignature(session.token, context.secret)
  return {
    userId: user.id,
    cookie: `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${signature}`)}`,
  }
}
