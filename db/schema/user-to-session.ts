import { users } from '@/db/schema/users'
import { primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { uuid } from '@/db/columns'
import { relations } from 'drizzle-orm'
import { sessions } from '@/db/schema/sessions'

/** 세션 참가자. (사용자, 세션) 조합당 한 행. */
export const userToSession = sqliteTable(
  'userToSession',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    sessionId: uuid('sessionId')
      .notNull()
      .references(() => sessions.id, {
        onDelete: 'cascade',
        onUpdate: 'cascade',
      }),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.sessionId] }),
  })
)

export const userToSessionRelations = relations(userToSession, ({ one }) => ({
  session: one(sessions, {
    fields: [userToSession.sessionId],
    references: [sessions.id],
  }),
  user: one(users, {
    fields: [userToSession.userId],
    references: [users.id],
  }),
}))
