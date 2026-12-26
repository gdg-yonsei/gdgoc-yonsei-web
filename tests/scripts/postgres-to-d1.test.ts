// @vitest-environment node
/** 보관한 마이그레이션으로 만든 Postgres(PGlite)의 행을 로컬 D1으로 옮기고, 앱의 스키마로 읽어 확인한다. */
import { is } from 'drizzle-orm'
import {
  SQLiteTable,
  SQLiteTimestamp,
  getTableConfig,
} from 'drizzle-orm/sqlite-core'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { schema } from '@/db/client'
import {
  type Query,
  readTables,
  TIME_TYPES,
  completionMark,
  sequenceStatements,
  tableStatements,
  verify,
} from '@/scripts/migrate/transfer'
import { emptyTables, getTestDb, rows } from '@/tests/helpers/d1-test-db'
import { openArchivedPostgres } from '@/tests/helpers/postgres-archive-db'

const SESSION = 'abcdefab-0000-4000-8000-000000000001'
const PROJECT = 'abcdefab-0000-4000-8000-000000000002'
const VISIT = 'abcdefab-0000-4000-8000-000000000003'
const VIEW = 'abcdefab-0000-4000-8000-000000000004'
// 문장 제한 100 KB보다 큰 본문. 따옴표, 줄바꿈, 세미콜론, 4바이트 글자가 조각의 경계에 걸린다.
const LONG = `it's "한글";\n-- 👩‍💻 \\ `.repeat(5_000)

let postgres: Awaited<ReturnType<typeof openArchivedPostgres>>

beforeAll(async () => {
  postgres = await openArchivedPostgres()
  await postgres.exec(`
    insert into "user" (id, name, email, role, "createdAt", "updatedAt", "isForeigner", "studentId") values
      ('MixedCase-u1', 'O''Brien; 지민', 'a@example.com', 'LEAD', '2026-01-02 03:04:05.678912', '2026-01-02 03:04:05.678912', true, 2025123456),
      ('u2', 'Two', 'b@example.com', 'MEMBER', '2026-01-02 03:04:05.678999', '2026-01-02 03:04:05.678912', false, null);
    insert into generations (name, "startDate") values ('gone', '2025-01-01'), ('25-26', '2025-09-01'), ('gone', '2025-01-01');
    delete from generations where name = 'gone';
    insert into parts (name, "generationId") values ('Web', 2);
    insert into users_to_parts (user_id, part_id, "userType") values ('MixedCase-u1', 1, 'Core');
    insert into sessions (id, name, "nameKo", "authorId", "partId", type, category, images, "publicOpen", "startAt") values
      ('${SESSION.toUpperCase()}', 'S', '세션', 'MixedCase-u1', 1, 'General Session', 'demo_day', '["https://cdn.example/a.png"]', true, null);
    insert into "userToSession" (user_id, "sessionId") values ('u2', '${SESSION}');
    insert into tags (name) values ('Go'), ('gone');
    delete from tags where name = 'gone';
    insert into oauth_client (id, "clientId", scopes, "redirectUris", metadata, "createdAt") values
      ('c', 'client', null, array['https://a.example/cb', 'say "hi", {ok}'], '{"n": 1.50, "s": "it''s"}', '2026-01-01');
    insert into maintenance_tasks (name, result) values ('strip-image-metadata-v1', '{"rewritten": 3}');
    insert into mcp_action_request (id, "userId", "clientName", tool, input, status, "createdAt", "expiresAt") values
      ('11111111-0000-4000-8000-000000000001', 'u2', 'Claude', 'approve_member', '{"userId": "new", "role": "member", "a": {"z": 1, "b": [2, "é"]}}', 'pending', '2026-01-01', '2026-01-02');
    insert into analytics_sessions (id, "visitorId", "startedAt", "lastSeenAt", "isNewVisitor", "isInternal", "landingPath", channel, "deviceType", browser, os, country) values
      ('${VISIT}', '${VISIT}', '2026-10-05 01:00:00', '2026-10-05 01:00:00', true, false, '/ko', 'Direct', 'mobile', 'Safari', 'iOS', 'KR');
    insert into analytics_page_views (id, "sessionId", "visitorId", "occurredAt", sequence, path, locale) values
      ('${VIEW}', '${VISIT}', '${VISIT}', '2026-10-05 01:00:00', 1, '/ko', 'ko');
    insert into analytics_events ("sessionId", "pageViewId", "occurredAt", name, path, metric, value) values
      ('${VISIT}', '${VIEW}', '2026-10-05 01:00:00', 'web_vital', '/ko', 'CLS', 0.30000000000000004);
  `)
  await postgres.query(
    `insert into projects (id, name, "authorId", "generationId", content, "contentKo") values ($1, 'P', 'u2', 2, $2, $2)`,
    [PROJECT, LONG]
  )
  // 기본 키가 없는 표다. 같은 행이 두 번 있으면 두 번 옮긴다.
  await postgres.exec(
    `insert into projects_to_tags (project_id, tag_id) values ('${PROJECT}', 1), ('${PROJECT}', 1)`
  )
}, 60_000)

const TIMES_AS_TEXT = Object.fromEntries(
  TIME_TYPES.map((type) => [type, (text: string) => text])
)

const withSource = <T>(run: (source: Query) => Promise<T>) =>
  postgres.transaction((transaction) =>
    run(
      async (query) =>
        (await transaction.query(query, [], { parsers: TIMES_AS_TEXT }))
          .rows as never
    )
  )

/** 만든 SQL을 외래 키 검사가 켜진 D1에서 순서대로 실행한다. */
async function move(change = (query: string) => query) {
  const statements: string[] = []
  await withSource(async (original) => {
    const source: Query = (query) => original(change(query))
    const tables = await readTables(source)
    for (const table of tables) {
      for await (const statement of tableStatements(source, table)) {
        statements.push(statement)
      }
    }
    statements.push(...(await sequenceStatements(source, tables)))
  })
  const { d1 } = await getTestDb()
  await d1.batch(statements.map((statement) => d1.prepare(statement)))
  return statements
}

const check = () => withSource((source) => verify(source, (sql) => rows(sql)))

beforeEach(emptyTables)

describe('moving Postgres rows to D1', () => {
  // 옮기기 전에 Worker가 요청을 받으면 같은 리소스를 다른 id로 이미 만들어 두었다.
  it('replaces the resource the Worker already created', async () => {
    await postgres.exec(
      `insert into oauth_resource (id, identifier, name) values ('from-postgres', 'https://a.example/api/mcp', 'GYMS')`
    )
    try {
      await rows(
        `insert into oauth_resource (id, identifier, name) values ('from-worker', 'https://a.example/api/mcp', 'GYMS') returning id`
      )
      await move()
      expect(await rows('select id from oauth_resource')).toEqual([
        { id: 'from-postgres' },
      ])
      expect((await check()).problems).toEqual([])
    } finally {
      await postgres.exec('delete from oauth_resource')
    }
  })

  it('keeps every value the app reads', async () => {
    const statements = await move()
    const { db } = await getTestDb()

    expect(
      await db.query.users.findFirst({
        where: (u, { eq }) => eq(u.role, 'LEAD'),
      })
    ).toMatchObject({
      id: 'MixedCase-u1',
      name: "O'Brien; 지민",
      isForeigner: true,
      studentId: 2025123456,
      createdAt: new Date('2026-01-02T03:04:05.678Z'),
    })
    expect(await db.query.sessions.findFirst()).toMatchObject({
      id: SESSION,
      type: 'General Session',
      category: 'demo_day',
      images: ['https://cdn.example/a.png'],
      publicOpen: true,
      startAt: null,
    })
    expect(await db.query.projects.findFirst()).toMatchObject({
      id: PROJECT,
      content: LONG,
      contentKo: LONG,
    })
    expect(await db.query.oauthClient.findFirst()).toMatchObject({
      scopes: null,
      redirectUris: ['https://a.example/cb', 'say "hi", {ok}'],
      metadata: { n: 1.5, s: "it's" },
    })
    expect(await db.query.analyticsEvents.findFirst()).toMatchObject({
      sessionId: VISIT,
      value: 0.1 + 0.2,
    })
    expect(await db.query.projectsToTags.findMany()).toHaveLength(2)
    expect(
      Math.max(...statements.map((statement) => Buffer.byteLength(statement)))
    ).toBeLessThan(100_000)
  })

  // 앱은 저장된 글자를 canonicalJson의 결과와 비교해 같은 요청을 찾는다.
  it('writes the input of a waiting MCP request the way the app compares it', async () => {
    await move()
    expect(await rows('select input from mcp_action_request')).toEqual([
      { input: '{"a":{"b":[2,"é"],"z":1},"role":"member","userId":"new"}' },
    ])
  })

  it('goes on numbering after the last ID that Postgres gave out', async () => {
    await move()
    const { db } = await getTestDb()
    const generation = { name: 'next', startDate: '2026-09-01' }
    // 3번은 지워진 행이 썼다.
    expect(
      await db.insert(schema.generations).values(generation).returning()
    ).toMatchObject([{ id: 4 }])
    expect(
      await db.insert(schema.tags).values({ name: 'next' }).returning()
    ).toMatchObject([{ id: 3 }])
    expect(
      await rows(
        'select seq from sqlite_sequence where name = ?',
        'analytics_events'
      )
    ).toEqual([{ seq: 1 }])
  })

  it('refuses a Postgres table or column that D1 does not have', async () => {
    await postgres.exec('alter table tags add column extra text')
    await expect(withSource(readTables)).rejects.toThrow('D1 has no tags.extra')
    await postgres.exec(
      'alter table tags drop column extra; create table extra (id text)'
    )
    await expect(withSource(readTables)).rejects.toThrow(
      'D1 has no table extra'
    )
    await postgres.exec('drop table extra')
  })

  it('leaves out the table of the booking service, which is not ours', async () => {
    await postgres.exec('create table booking_requests (id integer)')
    const names = (await withSource(readTables)).map(({ name }) => name)
    expect(names).not.toContain('booking_requests')
    await postgres.exec('drop table booking_requests')
  })
})

describe('verifying the move', () => {
  it('passes for a complete move and counts the times that became equal', async () => {
    await move()
    const { tables, problems, ties } = await check()
    expect(problems).toEqual([])
    expect(tables).toHaveLength(32)
    expect(tables).toContainEqual({
      name: 'user',
      source: 2,
      target: 2,
      same: true,
    })
    // 마이크로초만 다르던 두 사람의 가입 시각이 밀리초로는 같다.
    expect(ties).toEqual([{ column: 'user.createdAt', count: 1 }])
  })

  it.each([
    [
      'a changed value',
      `update "user" set name = 'x' where id = 'u2'`,
      'user: rows differ',
    ],
    [
      'a missing row',
      'delete from analytics_events',
      'analytics_events: rows differ',
    ],
    [
      'a number stored as text',
      `update "user" set "studentId" = 'x'`,
      'user: rows differ',
    ],
    [
      'a repeated row',
      `insert into projects_to_tags select * from projects_to_tags limit 1`,
      'projects_to_tags: rows differ',
    ],
    [
      'an upper-case uuid',
      `insert into analytics_sessions select upper(id), "visitorId", "startedAt", "lastSeenAt", "isNewVisitor", "isInternal", "landingPath", "referrerHost", "referrerPath", "utmSource", "utmMedium", "utmCampaign", "utmTerm", "utmContent", channel, "deviceType", browser, os, "screenWidth", "screenHeight", language, timezone, country from analytics_sessions`,
      'analytics_sessions.id: 1 not lower',
    ],
    [
      'a counter that would reuse an ID',
      `update sqlite_sequence set seq = 2 where name = 'generations'`,
      'generations: the next id would repeat an old one',
    ],
    [
      'a missing counter',
      `delete from sqlite_sequence where name = 'analytics_events'`,
      'analytics_events: the next id would repeat an old one',
    ],
  ])('reports %s', async (_, damage, problem) => {
    await move()
    await rows(damage)
    expect((await check()).problems).toContain(problem)
  })

  // 내보낼 때와 확인할 때 같은 식을 쓰므로, 식이 틀리면 두 쪽이 똑같이 틀려 서로는 맞는다.
  it.each([
    ['rounds times up', /floor\(/g, 'ceil(', 'user'],
    [
      'reads times in another zone',
      /extract\(epoch from ("\w+")\)/g,
      "extract(epoch from $1 - interval '9 hours')",
      'sessions',
    ],
    [
      'turns booleans around',
      /("\w+")::int::text/g,
      '(not $1)::int::text',
      'user',
    ],
    ['swaps day and month', /YYYY-MM-DD/g, 'YYYY-DD-MM', 'generations'],
    [
      'loses all but the first item of a list',
      /to_json\(("\w+")\)/g,
      'to_json($1[1:1])',
      'oauth_client',
    ],
    ['cuts long texts', /("content")::text/g, 'left($1, 1000)', 'projects'],
  ])(
    'notices a conversion that %s in both export and verify',
    async (_, correct, broken, table) => {
      let changed = 0
      const change = (query: string) =>
        query.replace(correct, (...match) => {
          changed += 1
          return broken.replace('$1', String(match[1]))
        })
      await move(change)
      const { problems, tables } = await withSource((source) =>
        verify(
          (query) => source(change(query)),
          (sql) => rows(sql)
        )
      )
      expect(changed).toBeGreaterThan(0)
      expect(problems).toContain(`${table}: rows differ from the raw rows`)
      expect(problems).not.toContain(`${table}: rows differ`)
      expect(tables.find(({ name }) => name === table)!.same).toBe(false)
    }
  )

  it('reports a reference that points at a missing row', async () => {
    await move()
    // D1은 외래 키를 지키므로 확인하는 쪽의 답만 바꾼다.
    const { problems } = await withSource((source) =>
      verify(source, (sql) =>
        sql === 'pragma foreign_key_check'
          ? Promise.resolve([{ table: 'parts' }])
          : rows(sql)
      )
    )
    expect(problems).toEqual(['1 rows point at a missing row'])
  })
})

// 이 행이 있으면 앱이 이미지를 지우기 시작한다. 확인되지 않은 복사본에 있으면 옛 사이트가 쓰는 이미지가 지워진다.
describe('the mark that the final copy is complete', () => {
  const NOW = new Date('2026-12-31T01:02:03.004Z')
  const mark = async () => {
    const sql = completionMark(await check(), NOW)
    if (sql) await rows(sql)
    return sql
  }
  const stored = async () =>
    (await getTestDb()).db.query.maintenanceTasks.findFirst({
      where: (task, { eq }) => eq(task.name, 'postgres-copy'),
    })

  it('is not in the exported statements', async () => {
    const statements = await move()
    expect(statements.join()).not.toContain('postgres-copy')
    expect(await stored()).toBeUndefined()
    expect((await check()).marked).toBe(false)
  })

  it('is one finished task, written after a check that found no problem', async () => {
    await move()
    await mark()
    expect(await stored()).toEqual({
      name: 'postgres-copy',
      cursor: null,
      leaseUntil: null,
      result: null,
      updatedAt: NOW,
      finishedAt: NOW,
    })
  })

  it('is not made when the check found a problem', async () => {
    await move()
    await rows(`update "user" set name = 'x' where id = 'u2'`)
    expect(await mark()).toBeNull()
    expect(await stored()).toBeUndefined()
  })

  it('is reported but is not a difference when the check runs again', async () => {
    await move()
    await mark()
    const again = await check()
    expect(again).toMatchObject({ problems: [], marked: true })
    expect(again.tables).toContainEqual({
      name: 'maintenance_tasks',
      source: 1,
      target: 1,
      same: true,
    })
    // 두 번 넣어도 처음 시각이 남는다.
    await rows(completionMark(again, new Date())!)
    expect((await stored())!.finishedAt).toEqual(NOW)
  })

  it('does not hide another extra task', async () => {
    await move()
    await rows(`insert into maintenance_tasks (name) values ('other')`)
    expect((await check()).problems).toContain('maintenance_tasks: rows differ')
  })

  it('stops the export when Postgres already has a row of that name', async () => {
    await postgres.exec(
      `insert into maintenance_tasks (name) values ('postgres-copy')`
    )
    try {
      await expect(move()).rejects.toThrow('postgres-copy')
    } finally {
      await postgres.exec(
        `delete from maintenance_tasks where name = 'postgres-copy'`
      )
    }
  })
})

// 유일 제약에 시각이 들어가면 마이크로초를 버릴 때 서로 다른 행이 부딪칠 수 있다.
it('has no unique key on a time', () => {
  const timed = Object.values(schema)
    .filter((value) => is(value, SQLiteTable))
    .flatMap((table) => {
      const { columns, indexes, primaryKeys } = getTableConfig(table)
      return [
        ...columns.filter((column) => column.primary || column.isUnique),
        ...primaryKeys.flatMap((key) => key.columns),
        ...indexes
          .filter((index) => index.config.unique)
          .flatMap((index) => index.config.columns),
      ]
    })
    .filter((column) => is(column, SQLiteTimestamp))
  expect(timed).toEqual([])
})
