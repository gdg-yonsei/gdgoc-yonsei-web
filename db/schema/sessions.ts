// 행사 시각은 서울 벽시계 시각에 UTC 라벨을 붙여 저장한다(lib/format/datetime.ts).
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, enumCheck, timestamp, uuid } from '@/db/columns'
import { users } from '@/db/schema/users'
import { relations } from 'drizzle-orm'
import { parts } from '@/db/schema/parts'
import { externalParticipants } from '@/db/schema/external-participants'
import { userToSession } from '@/db/schema/user-to-session'

/** 세션 종류: 기수 전체 대상(General) 또는 특정 파트 대상(Part). */
export const sessionTypeEnum = {
  enumValues: ['General Session', 'Part Session'],
} as const

/** 공개 사이트 세션 기록의 분류(필터와 배지에 쓰인다). */
export const activityCategoryEnum = {
  enumValues: ['tech_talk', 'part_session', 'hackathon', 'demo_day', 'devrel'],
} as const

export const sessions = sqliteTable(
  'sessions',
  {
    id: uuid('id')
      .$defaultFn(() => crypto.randomUUID())
      .notNull()
      .primaryKey(),
    name: text('name').notNull(),
    nameKo: text('nameKo').notNull(),
    description: text('description'),
    descriptionKo: text('descriptionKo'),
    mainImage: text('mainImage').notNull().default('/session-default.png'),
    images: text('images', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    authorId: text('authorId')
      .notNull()
      .references(() => users.id, {
        onDelete: 'no action',
        onUpdate: 'cascade',
      }),
    partId: integer('partId').references(() => parts.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),
    internalOpen: integer('internalOpen', { mode: 'boolean' }).default(false),
    publicOpen: integer('publicOpen', { mode: 'boolean' }).default(false),
    maxCapacity: integer('maxCapacity').default(0),
    location: text('location'),
    locationKo: text('locationKo'),
    type: text('type', { enum: sessionTypeEnum.enumValues }).default(
      'Part Session'
    ),
    category: text('category', { enum: activityCategoryEnum.enumValues })
      .notNull()
      .default('tech_talk'),
    displayOnWebsite: integer('displayOnWebsite', { mode: 'boolean' }).default(
      true
    ),
    startAt: timestamp('startAt'),
    endAt: timestamp('endAt'),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    updatedAt: timestamp('updatedAt').default(NOW).notNull(),
  },
  (table) => [
    enumCheck('sessions_type_check', table.type, sessionTypeEnum.enumValues),
    enumCheck(
      'sessions_category_check',
      table.category,
      activityCategoryEnum.enumValues
    ),
  ]
)

export const sessionRelations = relations(sessions, ({ one, many }) => ({
  part: one(parts, {
    fields: [sessions.partId],
    references: [parts.id],
  }),
  externalParticipants: many(externalParticipants),
  userToSession: many(userToSession),
  author: one(users, {
    fields: [sessions.authorId],
    references: [users.id],
  }),
}))
