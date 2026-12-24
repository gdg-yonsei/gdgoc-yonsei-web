import { beforeEach, describe, expect, it, vi } from 'vitest'

const testDb = vi.hoisted(() => ({
  current: null as null | Awaited<
    ReturnType<
      typeof import('@/tests/helpers/analytics-test-db').createAnalyticsTestDb
    >
  >,
}))
vi.mock('@/db', () => ({
  get db() {
    return testDb.current!.db
  },
}))

import { DEFAULT_ANALYTICS_FILTER } from '@/lib/analytics/filters'
import {
  getEvents,
  getNotFound,
  getPageDetail,
  getPages,
} from '@/lib/server/analytics/queries/pages'
import { withAnalyticsTimeout } from '@/lib/server/analytics/queries/sql'
import { insertSession } from '@/tests/helpers/analytics-fixtures'
import { createAnalyticsTestDb } from '@/tests/helpers/analytics-test-db'

const range = {
  filter: DEFAULT_ANALYTICS_FILTER,
  start: new Date('2026-10-01T00:00:00.000Z'),
  end: new Date('2026-10-08T00:00:00.000Z'),
}

beforeEach(async () => {
  testDb.current = await createAnalyticsTestDb()
  const client = testDb.current.client
  await insertSession(client, {
    id: '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e01',
    visitorId: '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d01',
    startedAt: '2026-10-02 01:00:00',
    channel: 'Organic Search',
    views: [
      {
        path: '/ko',
        at: '2026-10-02 01:00:00',
        engagementMs: 10_000,
        scroll: 80,
        title: '홈 | GDGoC Yonsei',
      },
      {
        path: '/ko/session/25-26',
        at: '2026-10-02 01:01:00',
        engagementMs: 30_000,
        scroll: 50,
      },
    ],
    events: [
      {
        name: 'cta',
        at: '2026-10-02 01:00:30',
        viewIndex: 0,
        label: 'join_instagram',
      },
      {
        name: 'outbound',
        at: '2026-10-02 01:02:00',
        viewIndex: 1,
        targetUrl: 'https://velog.io/x',
      },
    ],
  })
  await insertSession(client, {
    id: '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e02',
    visitorId: '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d02',
    startedAt: '2026-10-03 10:00:00',
    referrerHost: 'velog.io',
    channel: 'Referral',
    views: [
      { path: '/ko/old-link', at: '2026-10-03 10:00:00', isNotFound: true },
      {
        path: '/ko',
        at: '2026-10-03 10:00:10',
        engagementMs: 20_000,
        scroll: 100,
        title: '홈 | GDGoC Yonsei',
      },
    ],
    events: [
      {
        name: 'cta',
        at: '2026-10-03 10:00:20',
        viewIndex: 1,
        label: 'join_instagram',
      },
    ],
  })
})

describe('getPages', () => {
  it('reports views, engagement, scroll, entrances and exits per path', async () => {
    const rows = await withAnalyticsTimeout((tx) => getPages(tx, range))
    expect(rows[0]).toEqual({
      path: '/ko',
      title: '홈',
      contentGroup: 'home',
      views: 2,
      users: 2,
      avgEngagementSeconds: 15,
      scroll75Rate: 1,
      entrances: 1,
      exits: 1,
      exitRate: 0.5,
    })
  })
})

describe('getPageDetail', () => {
  it('lists previous and next pages with entrance and exit markers', async () => {
    const detail = await withAnalyticsTimeout((tx) =>
      getPageDetail(tx, { ...range, bucket: 'day', path: '/ko' })
    )
    expect(detail.totals.views).toBe(2)
    expect(detail.previousPages).toEqual([
      { path: '(entrance)', views: 1 },
      { path: '/ko/old-link', views: 1 },
    ])
    expect(detail.nextPages).toEqual([
      { path: '(exit)', views: 1 },
      { path: '/ko/session/25-26', views: 1 },
    ])
    expect(detail.scrollDepth).toEqual([
      { threshold: 25, rate: 1 },
      { threshold: 50, rate: 1 },
      { threshold: 75, rate: 1 },
      { threshold: 90, rate: 0.5 },
      { threshold: 100, rate: 0.5 },
    ])
    expect(detail.channels).toEqual([
      { channel: 'Organic Search', views: 1 },
      { channel: 'Referral', views: 1 },
    ])
    expect(detail.series).toEqual([
      { bucket: '2026-10-02', views: 1 },
      { bucket: '2026-10-03', views: 1 },
    ])
  })
})

describe('getEvents', () => {
  it('groups events by name and label or target', async () => {
    const rows = await withAnalyticsTimeout((tx) => getEvents(tx, range))
    expect(rows).toEqual([
      { name: 'cta', label: 'join_instagram', count: 2, sessions: 2 },
      { name: 'outbound', label: 'https://velog.io/x', count: 1, sessions: 1 },
    ])
  })
})

describe('getNotFound', () => {
  it('lists 404 paths with where visitors came from', async () => {
    const rows = await withAnalyticsTimeout((tx) => getNotFound(tx, range))
    expect(rows).toEqual([
      { path: '/ko/old-link', views: 1, referrer: 'velog.io' },
    ])
  })
})

// 수집 API는 한 세션에 같은 순번의 조회를 여러 개 받을 수 있다. 앞뒤 조회를 조인하면 행이 곱으로 늘었다.
describe('page flow with repeated sequence numbers', () => {
  const SESSION = '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e09'
  const REPEATS = 30

  beforeEach(async () => {
    const client = testDb.current!.client
    await insertSession(client, {
      id: SESSION,
      visitorId: '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d09',
      startedAt: '2026-10-05 01:00:00',
      views: [{ path: '/ko/flood', at: '2026-10-05 01:00:00' }],
    })
    await client.exec(`
      insert into analytics_page_views (id, "sessionId", "visitorId", "occurredAt", sequence, path, locale, "isNotFound")
      select gen_random_uuid(), '${SESSION}', '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d09',
        '2026-10-05 01:00:00', sequence, case sequence when 1 then '/ko/flood' else '/ko/missing' end, 'ko', sequence = 2
      from generate_series(1, ${REPEATS}), (values (1), (2)) as numbers(sequence)
      offset 1
    `)
  })

  it('counts each 404 view once', async () => {
    const rows = await withAnalyticsTimeout((tx) => getNotFound(tx, range))
    expect(rows).toContainEqual({
      path: '/ko/missing',
      views: REPEATS,
      referrer: '/ko/flood',
    })
  })

  it('counts each view once in the previous and next pages', async () => {
    const detail = await withAnalyticsTimeout((tx) =>
      getPageDetail(tx, { ...range, bucket: 'day', path: '/ko/flood' })
    )
    expect(detail.nextPages).toEqual([{ path: '/ko/missing', views: REPEATS }])
    expect(detail.previousPages).toEqual([
      { path: '(entrance)', views: REPEATS },
    ])
  })
})
