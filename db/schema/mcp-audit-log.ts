import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, enumCheck, timestamp, uuid } from '@/db/columns'
import { roleEnum, users } from '@/db/schema/users'

// 실패한 쓰기·관리 호출도 기록하며, 입력의 비밀성 키와 긴 문자열은 lib/mcp/audit.ts에서 가린다.
export const mcpAuditLog = sqliteTable(
  'mcp_audit_log',
  {
    id: uuid('id')
      .$defaultFn(() => crypto.randomUUID())
      .primaryKey(),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    userId: text('userId').references(() => users.id, { onDelete: 'set null' }),
    role: text('role', { enum: roleEnum.enumValues }).notNull(),
    clientId: text('clientId'),
    clientName: text('clientName'),
    tool: text('tool').notNull(),
    input: text('input', { mode: 'json' }).$type<unknown>().notNull(),
    outcome: text('outcome', { enum: ['ok', 'error'] }).notNull(),
    errorCode: text('errorCode'),
    targetId: text('targetId'),
    durationMs: integer('durationMs').notNull(),
  },
  (table) => [
    enumCheck('mcp_audit_log_role_check', table.role, roleEnum.enumValues),
    index('mcp_audit_log_userId_createdAt_idx').on(
      table.userId,
      table.createdAt
    ),
  ]
)
