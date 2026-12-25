import { projects } from '@/db/schema/projects'
import { tags } from '@/db/schema/tags'
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core'
import { uuid } from '@/db/columns'
import { relations } from 'drizzle-orm'

/** 프로젝트와 태그 연결. 어느 쪽이 지워져도 연결이 함께 지워진다. */
export const projectsToTags = sqliteTable('projects_to_tags', {
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, {
      onDelete: 'cascade',
      onUpdate: 'cascade',
    }),
  tagId: integer('tag_id')
    .notNull()
    .references(() => tags.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
})

export const projectsToTagsRelations = relations(projectsToTags, ({ one }) => ({
  tag: one(tags, {
    fields: [projectsToTags.tagId],
    references: [tags.id],
  }),
  project: one(projects, {
    fields: [projectsToTags.projectId],
    references: [projects.id],
  }),
}))
