// 행사 sessions와 달리 Better Auth가 쿠키로 관리하는 로그인 세션이다.
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'
import { users } from '@/db/schema/users'

/** 로그인 세션. `token`은 쿠키에 서명되어 담기는 원본 세션 토큰이다. */
export const authSessions = sqliteTable(
  'session',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    token: text('sessionToken').notNull().unique(),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires').notNull(),
    ipAddress: text('ipAddress'),
    userAgent: text('userAgent'),
    // 이 로그인에서 2차 인증을 마친 시각. 최고관리자는 이 값이 없으면 권한이 없다.
    secondFactorAt: timestamp('secondFactorAt'),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    updatedAt: timestamp('updatedAt').default(NOW).notNull(),
  },
  (session) => [index('session_userId_idx').on(session.userId)]
)
