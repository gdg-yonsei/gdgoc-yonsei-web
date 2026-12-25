/** 관리 서비스와 MCP 도구를 실제 Postgres 문법으로 검증하는 메모리 DB. 인증 테스트 DB에 앱의 모든 표를 연결한다. */
import { drizzle } from 'drizzle-orm/pglite'
import * as accountsSchema from '@/db/schema/accounts'
import * as authSessionsSchema from '@/db/schema/auth-sessions'
import * as authenticatorsSchema from '@/db/schema/authenticators'
import * as externalParticipantsSchema from '@/db/schema/external-participants'
import * as generationsSchema from '@/db/schema/generations'
import * as mcpActionRequestSchema from '@/db/schema/mcp-action-request'
import * as mcpAuditLogSchema from '@/db/schema/mcp-audit-log'
import * as oauthSchema from '@/db/schema/oauth'
import * as partsSchema from '@/db/schema/parts'
import * as projectsSchema from '@/db/schema/projects'
import * as projectsToTagsSchema from '@/db/schema/projects-to-tags'
import * as sessionsSchema from '@/db/schema/sessions'
import * as tagsSchema from '@/db/schema/tags'
import * as userToSessionSchema from '@/db/schema/user-to-session'
import * as usersSchema from '@/db/schema/users'
import * as usersToPartsSchema from '@/db/schema/users-to-parts'
import * as usersToProjectsSchema from '@/db/schema/users-to-projects'
import * as verificationTokensSchema from '@/db/schema/verification-tokens'
import { getAuthTestDb } from '@/tests/helpers/auth-test-db'

async function connect() {
  const { client } = await getAuthTestDb()
  return {
    client,
    db: drizzle(client, {
      schema: {
        ...accountsSchema,
        ...authSessionsSchema,
        ...authenticatorsSchema,
        ...externalParticipantsSchema,
        ...generationsSchema,
        ...mcpActionRequestSchema,
        ...mcpAuditLogSchema,
        ...oauthSchema,
        ...partsSchema,
        ...projectsSchema,
        ...projectsToTagsSchema,
        ...sessionsSchema,
        ...tagsSchema,
        ...userToSessionSchema,
        ...usersSchema,
        ...usersToPartsSchema,
        ...usersToProjectsSchema,
        ...verificationTokensSchema,
      },
    }),
  }
}

let shared: ReturnType<typeof connect> | null = null

/** 테스트 파일마다 한 번만 띄운다. `vi.mock('@/db')`에서 `db`로 넘겨 서비스와 도구를 그대로 실행한다. */
export function getGymsTestDb() {
  shared ??= connect()
  return shared
}
