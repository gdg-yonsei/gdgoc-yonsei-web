// @vitest-environment node
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { env } from 'cloudflare:workers'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { readMigrations } from '@/scripts/lib/local-d1'
import { backUpDatabase, databaseStatements } from '@/lib/server/backup'

const miniflare = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: 'export default { fetch: () => new Response(null) }',
    d1Databases: { DB: 'site', EMPTY: 'empty' },
    r2Buckets: { BACKUPS: 'backups' },
  })
)
const site = await miniflare.getD1Database('DB')
const bucket = await miniflare.getR2Bucket('BACKUPS')
Object.assign(env, { DB: site, BACKUPS: bucket })
afterAll(() => miniflare.dispose())

const NOW = new Date('2026-12-30T18:17:00Z')
const LONG = `그는 "it's"라고 했다.\n;-- 😀`.repeat(20_000)

async function contents(database: D1Database) {
  const all = async (sql: string) => (await database.prepare(sql).all()).results
  const objects = await all(
    "select type, name, sql from sqlite_master where name not glob '_cf_*' and name not glob 'sqlite_stat*' order by name"
  )
  const rows: Record<string, unknown[]> = {}
  for (const { name } of objects.filter(({ type }) => type === 'table')) {
    rows[String(name)] = await all(`select * from "${String(name)}"`)
  }
  return { objects, rows }
}

/** 모든 표의 모든 열을 채운 한 행. 글은 모두 'x', 수는 모두 1이라 외래 키가 저절로 맞는다. */
async function oneRowInEveryTable() {
  const { results } = await site
    .prepare(
      `select m.name as name, p.name as field, p.type as type from sqlite_master m, pragma_table_info(m.name) p
       where m.type = 'table' and m.name not glob '_cf_*' and m.name not glob 'sqlite_*'`
    )
    .all<{ name: string; field: string; type: string }>()
  const allowed: Record<string, string> = {
    'sessions.type': 'General Session',
    'sessions.category': 'tech_talk',
    'user.role': 'MEMBER',
    'mcp_audit_log.role': 'MEMBER',
    'users_to_parts.userType': 'Core',
  }
  return [...Map.groupBy(results, ({ name }) => name)].map(([name, fields]) =>
    site
      .prepare(
        `insert into "${name}" (${fields.map(({ field }) => `"${field}"`).join()}) values (${fields.map(() => '?').join()})`
      )
      .bind(
        ...fields.map(
          ({ field, type }) =>
            allowed[`${name}.${field}`] ??
            (/text/i.test(type) ? 'x' : /real/i.test(type) ? 0.1 + 0.2 : 1)
        )
      )
  )
}

beforeAll(async () => {
  const run = (sql: string, ...values: unknown[]) =>
    site.prepare(sql).bind(...values)
  await site.batch(
    (await readMigrations()).flatMap(({ statements }) =>
      statements.map((statement) => site.prepare(statement))
    )
  )
  await site.batch([
    run('PRAGMA defer_foreign_keys = on'),
    ...(await oneRowInEveryTable()),
    run('insert into tags (name) values (?), (?)', "it's", 'removed'),
    run("delete from tags where name = 'removed'"),
    run(
      'insert into user (id, name, email, major) values (?, ?, ?, ?), (?, ?, ?, null)',
      'z',
      `O'Brien; drop table "user"`,
      'z@example.com',
      '',
      'a',
      '김\r\n연세',
      'a@example.com'
    ),
    run(
      'insert into announcements (id, title, body, authorId) values (?, ?, ?, ?), (?, ?, ?, null)',
      'long',
      'NUL\0 뒤의 글',
      LONG,
      'z',
      'long-nul',
      '긴 글',
      `${LONG}\0끝`
    ),
    // 한 번에 읽는 수보다 많은 방문 기록. 지운 행이 있어 번호가 이어지지 않는다.
    run(
      `with recursive n(i) as (select 2 union all select i + 1 from n where i < 2600)
       insert into analytics_events (sessionId, pageViewId, path, name, occurredAt) select 'x', 'x', '/', 'event ' || i, i from n`
    ),
    run('delete from analytics_events where id between 900 and 1100'),
    // Cloudflare가 권하는 명령. SQLite가 되살릴 수 없는 통계 표를 만든다.
    run('ANALYZE'),
  ])
})
beforeEach(() => vi.spyOn(console, 'info').mockImplementation(() => undefined))

it('writes statements that D1 accepts and that bring everything back', async () => {
  const restored = await miniflare.getD1Database('EMPTY')
  const statements = await Array.fromAsync(databaseStatements(site))
  await restored.batch(statements.map((sql) => restored.prepare(sql)))

  const before = await contents(site)
  expect(Object.values(before.rows).filter((rows) => !rows.length)).toEqual([])
  expect(before.rows.analytics_events).toHaveLength(2399)
  expect(before.rows.announcements).toMatchObject([
    { id: 'x' },
    { title: 'NUL\0 뒤의 글', body: LONG },
    { body: `${LONG}\0끝` },
  ])
  expect(await contents(restored)).toEqual(before)
  await restored.prepare("insert into tags (name) values ('next')").run()
  // 지운 행의 ID를 다시 쓰지 않는다.
  expect((await contents(restored)).rows.tags).toMatchObject([
    { id: 1 },
    { id: 2, name: "it's" },
    { id: 4, name: 'next' },
  ])
})

it('keeps one readable file for each day in Seoul', async () => {
  await backUpDatabase(NOW)
  await backUpDatabase(NOW)
  expect((await bucket.list()).objects.map(({ key }) => key)).toEqual([
    '2026-12-31.sql.gz',
  ])
  const file = await bucket.get('2026-12-31.sql.gz')
  const restored = new DatabaseSync(':memory:')
  restored.exec(gunzipSync(await file!.arrayBuffer()).toString())
  expect(
    restored.prepare("select body from announcements where id = 'long'").get()
  ).toEqual({ body: LONG })
})

it('removes the oldest backups only after a new one is saved', async () => {
  const day = (index: number) =>
    `${new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10)}.sql.gz`
  for (let i = 0; i < 91; i++) await bucket.put(day(i), 'old')
  await bucket.put('by-hand/2020-01-01.sql.gz', 'kept')
  const keys = async () => (await bucket.list()).objects.map(({ key }) => key)

  const down = { put: () => Promise.reject(new Error('down')) }
  Object.assign(env, { BACKUPS: down })
  await expect(backUpDatabase(NOW)).rejects.toThrow('down')
  expect(await keys()).toContain(day(0))

  Object.assign(env, { BACKUPS: bucket })
  await backUpDatabase(NOW)
  const left = await keys()
  expect(left).toHaveLength(91)
  expect(left).not.toContain(day(1))
  expect(left).toEqual(
    expect.arrayContaining([
      day(2),
      '2026-12-31.sql.gz',
      'by-hand/2020-01-01.sql.gz',
    ])
  )
})
