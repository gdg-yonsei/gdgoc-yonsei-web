// 인증 앱(TOTP) 등록 정보. 사용자당 하나이며 비밀키는 암호화하고 복구 코드는 해시로만 남긴다.
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'
import { users } from '@/db/schema/users'

export const totpFactors = sqliteTable('totp_factor', {
  userId: text('userId')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  secret: text('secret').notNull(),
  /** SHA-256 hex 배열의 JSON 문자열. 쓴 코드는 뺀다. */
  recoveryCodes: text('recoveryCodes').notNull().default('[]'),
  /** 첫 코드를 확인하고 등록을 마친 시각. 설정 중인 비밀키는 여기가 아니라 `verification`에 둔다. */
  confirmedAt: timestamp('confirmedAt').notNull(),
  /** 마지막으로 받아들인 코드의 시간 칸. 같은 코드를 두 번 받지 않는다. */
  lastStep: integer('lastStep').notNull().default(0),
  failedCount: integer('failedCount').notNull().default(0),
  lockedUntil: timestamp('lockedUntil'),
  createdAt: timestamp('createdAt').default(NOW).notNull(),
})
