/**
 * 실행 중인 e2e Worker의 D1. 로컬 미리보기가 여는 탐색기 API로 질의하므로 Worker와 같은 DB를 보고, 파일을 함께 열어
 * 생기는 잠금 문제도 없다. localhost에만 연결한다.
 */
import { createDatabase } from '../../../db/client'
import { readMigrations } from '../../../scripts/lib/local-d1'
import { E2E_BASE_URL } from '../setup/worker-env'

type RawResult = {
  success: boolean
  errors: { message: string }[]
  result: {
    results: { columns: string[]; rows: unknown[][] }
    meta: Record<string, unknown>
  }[]
}

// 탐색기 API는 문자열 매개변수만 받는다. 숫자·불리언·null은 SQL에 직접 적는다. Drizzle의 `?`는 모두 매개변수 자리다.
function bindLiterals(sql: string, params: unknown[]) {
  const texts: string[] = []
  let index = 0
  const bound = sql.replaceAll('?', () => {
    const value = params[index++]
    if (typeof value === 'string') {
      texts.push(value)
      return '?'
    }
    if (value === null || value === undefined) return 'null'
    return Number(value).toString()
  })
  return { sql: bound, params: texts }
}

/** `origin`에서 도는 Worker의 D1. */
export function d1At(origin: string): D1Database {
  const explorer = `${origin}/cdn-cgi/local/explorer/api/d1/database`
  let databaseId: Promise<string> | undefined

  async function findDatabaseId(): Promise<string> {
    const response = await fetch(explorer)
    const body = (await response.json()) as { result: { uuid: string }[] }
    return body.result[0]!.uuid
  }

  async function query(sql: string, params: unknown[]) {
    databaseId ??= findDatabaseId()
    const response = await fetch(`${explorer}/${await databaseId}/raw`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(bindLiterals(sql, params)),
    })
    const body = (await response.json()) as RawResult
    if (!body.success) {
      throw new Error(`D1: ${body.errors.map((e) => e.message).join(', ')}`)
    }
    return body.result[0]!
  }

  // Drizzle이 쓰는 D1 메서드만 있다. batch는 원자적이지 않다. 시드와 확인에는 필요 없다.
  function statement(sql: string, params: unknown[] = []) {
    const all = async () => {
      const { results, meta } = await query(sql, params)
      return {
        success: true,
        meta,
        results: results.rows.map((row) =>
          Object.fromEntries(results.columns.map((name, i) => [name, row[i]]))
        ),
      }
    }
    return {
      bind: (...values: unknown[]) => statement(sql, values),
      all,
      run: all,
      raw: async () => (await query(sql, params)).results.rows,
    }
  }

  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: ReturnType<typeof statement>[]) => {
      const results = []
      for (const item of statements) results.push(await item.all())
      return results
    },
  } as unknown as D1Database
}

export const e2eD1 = d1At(E2E_BASE_URL)
export const e2eDatabase = createDatabase(e2eD1)

/** 빈 D1에 마이그레이션을 적용한다. */
export async function migrate(d1: D1Database) {
  for (const { statements } of await readMigrations()) {
    for (const statement of statements) await d1.prepare(statement).run()
  }
}
