// Better Auth 패스키 모델의 테이블 이름은 Auth.js 호환성을 위해 유지한다.
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'
import { users } from '@/db/schema/users'

/** 사용자가 등록한 패스키. 한 사용자가 여러 기기의 패스키를 가질 수 있다. */
export const passkeys = sqliteTable(
  'authenticator',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text('name'),
    publicKey: text('credentialPublicKey').notNull(),
    userId: text('userId')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialID: text('credentialID').notNull().unique(),
    counter: integer('counter').notNull(),
    deviceType: text('credentialDeviceType').notNull(),
    backedUp: integer('credentialBackedUp', { mode: 'boolean' }).notNull(),
    transports: text('transports'),
    createdAt: timestamp('createdAt').default(NOW),
    aaguid: text('aaguid'),
    /**
     * 기기가 본인 확인(지문·얼굴·PIN)을 한 마지막 시각. 비어 있으면 최고관리자의 2차 인증 수단으로 세지 않는다.
     * 등록은 본인 확인을 못 하는 보안 키로도 되지만 2차 인증 확인은 통과하지 못한다.
     */
    userVerifiedAt: timestamp('userVerifiedAt'),

    // Better Auth는 더 이상 쓰지 않는다. Auth.js에서 옮긴 자격 증명을 되돌릴 때
    // 계정 참조를 잃지 않도록 nullable로 남겨 둔다.
    authjsProviderAccountId: text('providerAccountId'),
  },
  (passkey) => [index('authenticator_userId_idx').on(passkey.userId)]
)
