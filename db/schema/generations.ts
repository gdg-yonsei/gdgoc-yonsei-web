// 세션의 기수는 소속 파트를 통해 결정된다.
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'
import { relations } from 'drizzle-orm'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'

/** 기수. `name`은 URL에 쓰이므로 바꾸면 공개 페이지 주소도 바뀐다. */
export const generations = sqliteTable('generations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  startDate: text('startDate').notNull(),
  endDate: text('endDate'),
  name: text('name').notNull(),
  createdAt: timestamp('createdAt').default(NOW),
  updatedAt: timestamp('updatedAt').default(NOW),
})

export const generationsRelations = relations(generations, ({ many }) => ({
  parts: many(parts),
  projects: many(projects),
}))
