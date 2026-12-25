// `@/db`를 가져오지 않으므로 Node에서 도는 시드도 쓴다.
import { getTableColumns } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'

/** D1이 문장 하나에 허용하는 매개변수 수. */
const MAX_BOUND_PARAMETERS = 100

/** 한 INSERT가 매개변수 제한 안에 들도록 나눈 행 묶음. */
export function insertChunks<Table extends SQLiteTable>(
  table: Table,
  rows: readonly Table['$inferInsert'][]
): Table['$inferInsert'][][] {
  const perStatement = Math.floor(
    MAX_BOUND_PARAMETERS / Object.keys(getTableColumns(table)).length
  )
  return Array.from({ length: Math.ceil(rows.length / perStatement) }, (_, i) =>
    rows.slice(i * perStatement, (i + 1) * perStatement)
  )
}
