import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp, uuid } from '@/db/columns'
import { users } from '@/db/schema/users'

// MCP로 부른 승인·역할 변경·삭제는 실행하지 않고 여기에 요청으로 남긴다. 요청한 사람이 웹에서 확정해야 실행된다.
// input은 도구 스키마를 통과한 값 그대로다. 확정할 때 이 값으로 도구를 실행한다.
export const mcpActionRequest = sqliteTable(
  'mcp_action_request',
  {
    id: uuid('id')
      .$defaultFn(() => crypto.randomUUID())
      .primaryKey(),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('clientId'),
    clientName: text('clientName'),
    tool: text('tool').notNull(),
    input: text('input', { mode: 'json' }).$type<unknown>().notNull(),
    status: text('status', { enum: ['pending', 'approved', 'rejected'] })
      .default('pending')
      .notNull(),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    expiresAt: timestamp('expiresAt').notNull(),
    decidedAt: timestamp('decidedAt'),
  },
  (table) => [
    index('mcp_action_request_userId_createdAt_idx').on(
      table.userId,
      table.createdAt
    ),
  ]
)
