// D1 바인딩으로 Drizzle 클라이언트를 만든다. `cloudflare:workers`를 가져오지 않으므로 Node에서 도는 시드와
// 테스트도 Miniflare의 로컬 D1을 넘겨 그대로 쓴다. 앱 코드는 `@/db`의 `db`를 쓴다.
import { drizzle } from 'drizzle-orm/d1'
import type { Logger } from 'drizzle-orm/logger'

import * as accountsSchema from '@/db/schema/accounts'
import * as authSessionsSchema from '@/db/schema/auth-sessions'
import * as authenticatorsSchema from '@/db/schema/authenticators'
import * as generationsSchema from '@/db/schema/generations'
import * as partsSchema from '@/db/schema/parts'
import * as projectsSchema from '@/db/schema/projects'
import * as projectsToTagsSchema from '@/db/schema/projects-to-tags'
import * as sessionsSchema from '@/db/schema/sessions'
import * as tagsSchema from '@/db/schema/tags'
import * as usersSchema from '@/db/schema/users'
import * as usersToPartsSchema from '@/db/schema/users-to-parts'
import * as usersToProjectsSchema from '@/db/schema/users-to-projects'
import * as verificationTokensSchema from '@/db/schema/verification-tokens'
import * as externalParticipantsSchema from '@/db/schema/external-participants'
import * as userToSessionSchema from '@/db/schema/user-to-session'
import * as oauthSchema from '@/db/schema/oauth'
import * as mcpAuditLogSchema from '@/db/schema/mcp-audit-log'
import * as mcpImageUploadSchema from '@/db/schema/mcp-image-upload'
import * as announcementsSchema from '@/db/schema/announcements'
import * as analyticsSchema from '@/db/schema/analytics'
import * as mcpActionRequestSchema from '@/db/schema/mcp-action-request'
import * as maintenanceTasksSchema from '@/db/schema/maintenance-tasks'

export const schema = {
  ...accountsSchema,
  ...authSessionsSchema,
  ...authenticatorsSchema,
  ...generationsSchema,
  ...partsSchema,
  ...projectsSchema,
  ...projectsToTagsSchema,
  ...sessionsSchema,
  ...tagsSchema,
  ...usersSchema,
  ...usersToPartsSchema,
  ...usersToProjectsSchema,
  ...verificationTokensSchema,
  ...externalParticipantsSchema,
  ...userToSessionSchema,
  ...oauthSchema,
  ...mcpAuditLogSchema,
  ...mcpImageUploadSchema,
  ...announcementsSchema,
  ...analyticsSchema,
  ...mcpActionRequestSchema,
  ...maintenanceTasksSchema,
}

export function createDatabase(d1: D1Database, logger?: Logger) {
  return drizzle(d1, { schema, logger })
}

export type Database = ReturnType<typeof createDatabase>
