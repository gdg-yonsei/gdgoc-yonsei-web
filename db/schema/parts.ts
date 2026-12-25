import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'
import { relations } from 'drizzle-orm'
import { generations } from '@/db/schema/generations'
import { usersToParts } from '@/db/schema/users-to-parts'
import { sessions } from '@/db/schema/sessions'

/** 파트. `displayOrder`가 작을수록 공개 사이트에서 먼저 보인다. */
export const parts = sqliteTable('parts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  description: text('description'),
  generationsId: integer('generationId').references(() => generations.id, {
    onDelete: 'cascade',
    onUpdate: 'cascade',
  }),
  createdAt: timestamp('createdAt').default(NOW),
  updatedAt: timestamp('updatedAt').default(NOW),
  displayOrder: integer('displayOrder').notNull().default(10),
})

export const partsRelations = relations(parts, ({ one, many }) => ({
  generation: one(generations, {
    fields: [parts.generationsId],
    references: [generations.id],
  }),
  usersToParts: many(usersToParts),
  sessions: many(sessions),
}))
