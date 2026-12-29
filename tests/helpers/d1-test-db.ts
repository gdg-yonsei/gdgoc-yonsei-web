/**
 * 테스트 파일마다 하나씩 띄우는 로컬 D1. 모든 마이그레이션이 적용돼 있다.
 * Miniflare는 jsdom에서 뜨지 않으므로 쓰는 파일의 첫 줄에 `// @vitest-environment node`가 있어야 한다.
 */
import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { afterAll } from 'vitest'
import { createDatabase } from '@/db/client'
import { openMemoryD1 } from '@/scripts/lib/local-d1'

/** 실행된 SQL 문. 테스트가 비우고 읽어 어떤 조회가 나갔는지 확인한다. */
export const queryLog: string[] = []

type Competitor = { before: RegExp; write: () => Promise<unknown> }
let competitor: Competitor | null = null

/**
 * `before`에 맞는 문장(또는 그 문장이 든 batch)이 실행되기 직전에 `write`를 한 번 실행한다.
 * 읽기와 쓰기 사이에 다른 요청의 쓰기가 끼어든 상황을 만든다.
 */
export function interleave(before: RegExp, write: () => Promise<unknown>) {
  competitor = { before, write }
}

/** 끼워 넣기로 한 쓰기가 아직 실행되지 않았는지. 테스트가 정말 끼어들었는지 확인하고 비운다. */
export function takePendingInterleave(): boolean {
  const pending = competitor !== null
  competitor = null
  return pending
}

let failing: RegExp | null = null

/** `matching`에 맞는 문장을 모두 실패시킨다. 돌려준 함수를 부르면 다시 정상으로 돌아온다. */
export function failQueries(matching: RegExp): () => void {
  failing = matching
  return () => {
    failing = null
  }
}

async function beforeExecute(sql: string) {
  if (failing?.test(sql)) throw new Error('db down')
  if (!competitor?.before.test(sql)) return
  const { write } = competitor
  competitor = null
  await write()
}

const EXECUTE = new Set(['all', 'run', 'raw', 'first'])

function observe(d1: D1Database): D1Database {
  const originals = new WeakMap<object, { statement: object; sql: string }>()

  function wrap(statement: D1PreparedStatement, sql: string) {
    const proxy: D1PreparedStatement = new Proxy(statement, {
      get(target, key) {
        const member = Reflect.get(target, key) as unknown
        if (typeof member !== 'function') return member
        if (key === 'bind') {
          return (...values: unknown[]) => wrap(target.bind(...values), sql)
        }
        const call = member.bind(target) as (...args: unknown[]) => unknown
        if (!EXECUTE.has(String(key))) return call
        return async (...args: unknown[]) => {
          await beforeExecute(sql)
          return call(...args)
        }
      },
    })
    originals.set(proxy, { statement, sql })
    return proxy
  }

  return new Proxy(d1, {
    get(target, key) {
      if (key === 'prepare') {
        return (sql: string) => wrap(target.prepare(sql), sql)
      }
      if (key === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          const entries = statements.map((item) => originals.get(item)!)
          queryLog.push(...entries.map(({ sql }) => sql))
          await beforeExecute(entries.map(({ sql }) => sql).join(';\n'))
          return target.batch(
            entries.map(({ statement }) => statement as D1PreparedStatement)
          )
        }
      }
      const member = Reflect.get(target, key) as unknown
      return typeof member === 'function' ? member.bind(target) : member
    },
  })
}

async function startDb() {
  const { d1, dispose } = await openMemoryD1()
  const db = createDatabase(observe(d1), {
    logQuery: (query) => queryLog.push(query),
  })
  return { d1, db, dispose }
}

let shared: ReturnType<typeof startDb> | null = null

/** `vi.mock('@/db')`에서 `db`로 넘겨 서비스 코드를 그대로 실행한다. */
export function getTestDb() {
  shared ??= startDb()
  return shared
}

/** 직접 쓴 SQL의 결과 행. 시각은 밀리초 숫자, 참·거짓은 1과 0으로 나온다. */
export async function rows<T = Record<string, unknown>>(
  sql: string,
  ...params: unknown[]
): Promise<T[]> {
  const { d1 } = await getTestDb()
  const { results } = await d1
    .prepare(sql)
    .bind(...params)
    .all<T>()
  return results
}

/** 모든 표를 비우고 자동 증가 ID를 1부터 다시 센다. */
export async function emptyTables(): Promise<void> {
  const { d1 } = await getTestDb()
  const tables = await rows<{ name: string }>(
    `select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '\\_cf\\_%' escape '\\'`
  )
  await d1.batch([
    d1.prepare('pragma defer_foreign_keys = on'),
    ...tables.map(({ name }) => d1.prepare(`delete from "${name}"`)),
    d1.prepare('delete from sqlite_sequence'),
  ])
}

afterAll(async () => {
  await (await shared)?.dispose()
})
