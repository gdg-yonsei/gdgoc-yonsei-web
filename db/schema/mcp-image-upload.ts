import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp, uuid } from '@/db/columns'
import { users } from '@/db/schema/users'

// 웹·MCP 업로드 기록. 거절을 포함한 예약 수(시간당)와 sizeBytes 합(24시간)으로 한도를 센다.
// URL 가져오기는 objectKey 없이 예약하고, sizeBytes는 받은 뒤에 적는다. 예전 웹 업로드 기록에는 키와 크기가 없다.
// 만료된 기록은 임대로 정리·재시도하며, 어디에도 쓰이지 않는 객체만 지운다. 사용자 삭제 시에도 보존한다.
// `copy`는 이미지를 저장할 때 만든 복사본이다. `removed`는 버킷이 잠긴 동안 지운 이미지다(storage/removal-gate.ts).
// 둘 다 userId가 없어 한도에 들어가지 않는다. kind에는 CHECK를 두지 않는다.
export const mcpImageUpload = sqliteTable(
  'mcp_image_upload',
  {
    id: uuid('id')
      .$defaultFn(() => crypto.randomUUID())
      .primaryKey(),
    objectKey: text('objectKey').unique(),
    userId: text('userId').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind', {
      enum: ['presigned', 'import', 'web', 'copy', 'removed'],
    }).notNull(),
    sizeBytes: integer('sizeBytes'),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    expiresAt: timestamp('expiresAt').notNull(),
    completedAt: timestamp('completedAt'),
    rejectedAt: timestamp('rejectedAt'),
    claimedAt: timestamp('claimedAt'),
  },
  (table) => [
    index('mcp_image_upload_userId_createdAt_idx').on(
      table.userId,
      table.createdAt
    ),
    index('mcp_image_upload_expiresAt_idx').on(table.expiresAt),
  ]
)
