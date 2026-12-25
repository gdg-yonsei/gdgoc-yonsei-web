import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, timestamp } from '@/db/columns'

// 이미 쌓인 데이터를 한 번 훑어 고치는 작업의 진행 상태. 서버가 도중에 다시 떠도 cursor부터 이어서 하고,
// leaseUntil이 지나지 않았으면 다른 프로세스가 하고 있는 것이다. finishedAt이 있으면 다시 하지 않는다.
export const maintenanceTasks = sqliteTable('maintenance_tasks', {
  name: text('name').primaryKey(),
  cursor: text('cursor'),
  leaseUntil: timestamp('leaseUntil'),
  result: text('result', { mode: 'json' }).$type<Record<string, number>>(),
  updatedAt: timestamp('updatedAt').default(NOW).notNull(),
  finishedAt: timestamp('finishedAt'),
})
