/**
 * D1 쓰기 도구. D1에는 대화형 트랜잭션과 행 잠금이 없고, `db.batch`가 한 트랜잭션으로 실행되는 유일한 단위다.
 * 읽은 뒤 쓰는 사이에 다른 쓰기가 끼어들 수 있으므로, 읽고 정한 조건은 batch 안에서 `guard`로 다시 확인한다.
 */
import { getTableColumns, sql, type SQL } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { db } from '@/db'

export type Statement = BatchItem<'sqlite'>

/** 문장 하나에 넣을 수 있는 매개변수 수. */
const MAX_BOUND_PARAMETERS = 100

/** 문장을 순서대로 한 트랜잭션으로 실행한다. 하나라도 실패하면 모두 되돌려진다. */
export function runBatch(statements: readonly Statement[]) {
  return db.batch(statements as [Statement, ...Statement[]])
}

/**
 * 조건이 거짓이거나 NULL이면 오류를 내어 batch 전체를 되돌리는 문장. 행을 0개 고친 UPDATE는 batch를 멈추지
 * 못하므로 필요하다. SQLite의 `raise()`는 트리거에서만 쓸 수 있어, 잘못된 JSON을 읽는 오류로 대신한다.
 */
export function guard(condition: SQL): Statement {
  return db
    .select({
      held: sql`case when ${condition} then 1 else json('batch guard') end`,
    })
    .from(sql`(select 1)`)
}

/** `guard`가 막아서 되돌려진 batch인지. JSON을 읽는 다른 문장을 batch에 넣지 않아야 구별된다. */
export function isGuardFailure(error: unknown): boolean {
  return error instanceof Error && error.message.includes('malformed JSON')
}

/** 행이 몇 개든 매개변수 제한 안에 들도록 나눈 INSERT들. 함께 저장되도록 한 batch에 넣어야 한다. */
export function insertAll<Table extends SQLiteTable>(
  table: Table,
  rows: readonly Table['$inferInsert'][]
) {
  const perStatement = Math.floor(
    MAX_BOUND_PARAMETERS / Object.keys(getTableColumns(table)).length
  )
  return Array.from({ length: Math.ceil(rows.length / perStatement) }, (_, i) =>
    db
      .insert(table)
      .values(rows.slice(i * perStatement, (i + 1) * perStatement))
  )
}

/** 길이가 정해지지 않은 목록의 `IN`. 목록 전체를 JSON 매개변수 하나로 넘겨 매개변수 제한에 걸리지 않는다. */
export function inList(column: SQLiteColumn, values: readonly unknown[]): SQL {
  const list = JSON.stringify(
    values.map((value) => column.mapToDriverValue(value))
  )
  return sql`${column} in (select value from json_each(${list}))`
}
