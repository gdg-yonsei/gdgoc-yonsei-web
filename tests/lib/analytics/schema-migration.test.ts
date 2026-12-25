// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { openArchivedPostgres } from '@/tests/helpers/postgres-archive-db'
import { insertSession } from '@/tests/helpers/analytics-fixtures'
import { getTestDb, rows as d1Rows } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

describe('analytics tables', () => {
  it('deletes the views and events of a deleted session', async () => {
    await insertSession({
      id: '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e11',
      visitorId: '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d22',
      startedAt: '2026-10-05 01:00:00',
      events: [{ name: 'cta', at: '2026-10-05 01:01:00' }],
    })
    expect(await d1Rows('select id from analytics_events')).toHaveLength(1)

    await d1Rows('delete from analytics_sessions')

    expect(await d1Rows('select id from analytics_page_views')).toEqual([])
    expect(await d1Rows('select id from analytics_events')).toEqual([])
  })
})

// 운영 Postgres에 이미 적용된 마이그레이션이다. 데이터를 옮길 원본이 이 결과를 따른다.
describe('archived analytics migration 0041', () => {
  let client: Awaited<ReturnType<typeof openArchivedPostgres>>
  beforeAll(async () => {
    client = await openArchivedPostgres()
  }, 60_000)
  afterEach(async () => {
    await client.exec('truncate analytics_sessions restart identity cascade')
  })

  // 세션당 조회 상한이 없던 때 한 세션에 쌓을 수 있던 양이다. 실패하면 배포가 멈춘다.
  it('renumbers a session with more repeated views than a smallint can count', async () => {
    const session = '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e11'
    await client.exec(`
      drop index "analytics_page_views_sessionId_sequence_key";
      create index "analytics_page_views_sessionId_sequence_idx" on analytics_page_views ("sessionId", sequence);
      insert into analytics_sessions (id, "visitorId", "startedAt", "lastSeenAt", "isNewVisitor", "isInternal",
        "landingPath", channel, "deviceType", browser, os, country)
      values ('${session}', '${session}', now(), now(), true, false, '/ko', 'Direct', 'desktop', 'Chrome', 'macOS', 'KR');
      insert into analytics_page_views (id, "sessionId", "visitorId", "occurredAt", sequence, path, locale)
      select gen_random_uuid(), '${session}', '${session}', now(), case n when 0 then 10000 else 1 end, '/ko', 'ko'
      from generate_series(0, 30000) as n;
    `)
    await client.exec(
      await readFile(
        'drizzle/postgres-archive/0041_analytics_unique_sequence.sql',
        'utf8'
      )
    )
    const { rows } = await client.query(
      'select count(*)::int as views, count(distinct sequence)::int as numbers from analytics_page_views'
    )
    expect(rows).toEqual([{ views: 30_001, numbers: 30_001 }])
  }, 30_000)

  it('renumbers repeated page views and masks contact links left by older code', async () => {
    const session = '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e11'
    const other = '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e12'
    const visitor = '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d22'
    const view = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
    // 0041을 적용하기 전의 표로 되돌린다.
    await client.exec(`
      drop index "analytics_page_views_sessionId_sequence_key";
      create index "analytics_page_views_sessionId_sequence_idx" on analytics_page_views ("sessionId", sequence);
      insert into analytics_sessions (id, "visitorId", "startedAt", "lastSeenAt", "isNewVisitor", "isInternal",
        "landingPath", channel, "deviceType", browser, os, country)
      select id::uuid, '${visitor}', now(), now(), true, false, '/ko', 'Direct', 'desktop', 'Chrome', 'macOS', 'KR'
      from (values ('${session}'), ('${other}')) as sessions(id);
      insert into analytics_page_views (id, "sessionId", "visitorId", "occurredAt", sequence, path, locale)
      select id::uuid, session::uuid, '${visitor}', at::timestamp, sequence, '/ko', 'ko'
      from (values
        ('${view(1)}', '${session}', '2026-10-05 01:00', 1),
        ('${view(2)}', '${session}', '2026-10-05 01:01', 2),
        ('${view(3)}', '${session}', '2026-10-05 01:02', 2),
        ('${view(4)}', '${session}', '2026-10-05 01:03', 1),
        ('${view(5)}', '${session}', '2026-10-05 01:04', 3),
        ('${view(6)}', '${other}', '2026-10-05 01:00', 2)
      ) as views(id, session, at, sequence);
      insert into analytics_events ("sessionId", "pageViewId", "occurredAt", name, path, "targetUrl")
      select '${session}', '${view(1)}', now(), 'contact', '/ko', target
      from (values ('MailTo:person@example.com?subject=hi'), ('tel:+82-10-0000-0000'), ('mailto:'),
        ('https://example.com/mailto:x'), (null)) as targets(target);
    `)

    await client.exec(
      await readFile(
        'drizzle/postgres-archive/0041_analytics_unique_sequence.sql',
        'utf8'
      )
    )

    const views = await client.query(
      'select id, sequence from analytics_page_views order by id'
    )
    expect(views.rows).toEqual([
      { id: view(1), sequence: 1 },
      { id: view(2), sequence: 2 },
      { id: view(3), sequence: 4 },
      { id: view(4), sequence: 5 },
      { id: view(5), sequence: 3 },
      { id: view(6), sequence: 2 },
    ])
    const targets = await client.query<{ targetUrl: string | null }>(
      'select "targetUrl" from analytics_events order by id'
    )
    expect(targets.rows.map((row) => row.targetUrl)).toEqual([
      'mailto:',
      'tel:',
      'mailto:',
      'https://example.com/mailto:x',
      null,
    ])
    await expect(
      client.exec(
        `update analytics_page_views set sequence = 1 where id = '${view(2)}'`
      )
    ).rejects.toThrow(/duplicate key/)
  })
})
