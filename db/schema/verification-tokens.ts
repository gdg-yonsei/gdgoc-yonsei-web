import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'

/** 일회성 인증 값. 만료되면 Better Auth가 정리한다. */
export const verification = sqliteTable(
  'verificationToken',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    identifier: text('identifier').notNull(),
    value: text('token').notNull(),
    expiresAt: timestamp('expires').notNull(),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    updatedAt: timestamp('updatedAt').default(NOW).notNull(),
  },
  (verificationToken) => [
    index('verificationToken_identifier_idx').on(verificationToken.identifier),
  ]
)
