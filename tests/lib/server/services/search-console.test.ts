import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  // 공유 캐시와 프로세스 캐시 중 무엇을 쓰든 같은 응답을 준다. 어느 쪽인지는 `sharedCalls`로 본다.
  fetchSearchAnalytics: vi.fn(),
  sharedCalls: vi.fn(),
  getSearchConsoleEnv: vi.fn(),
  aggregateSessions: vi.fn(),
}))

vi.mock('@/db', () => ({
  db: {
    transaction: (work: (tx: unknown) => unknown) => work({ execute: vi.fn() }),
  },
}))
vi.mock('@/lib/server/analytics/search-console/reports', () => ({
  fetchLocalSearchAnalytics: mocks.fetchSearchAnalytics,
  fetchSharedSearchAnalytics: (request: unknown) => {
    mocks.sharedCalls(request)
    return mocks.fetchSearchAnalytics(request)
  },
}))
vi.mock('@/lib/server/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/env')>()),
  getSearchConsoleEnv: mocks.getSearchConsoleEnv,
}))
vi.mock('@/lib/server/analytics/queries/sessions', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/analytics/queries/sessions')
  >()),
  aggregateSessions: mocks.aggregateSessions,
}))

import { DEFAULT_ANALYTICS_FILTER } from '@/lib/analytics/filters'
import { withAnalyticsTimeout } from '@/lib/server/analytics/queries/sql'
import { SearchConsoleError } from '@/lib/server/analytics/search-console/client'
import {
  SEARCH_READS_PER_MINUTE,
  getSearchConsoleOverview,
  getSearchConsoleTable,
  getSeoOpportunities,
  searchDateWindow,
} from '@/lib/server/services/admin/search-console'
import type { Actor } from '@/lib/server/services/admin/types'

const NOW = new Date('2026-10-14T05:00:00.000Z')
const member: Actor = {
  userId: 'm',
  role: 'MEMBER',
  scopes: 'session',
  via: 'web',
}
const metrics = { clicks: 5, impressions: 100, ctr: 0.05, position: 4 }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSearchConsoleEnv.mockReturnValue({
    clientEmail: 'a@b.iam.gserviceaccount.com',
    privateKey: 'k',
    siteUrl: 'https://gdgoc.yonsei.ac.kr/',
  })
})

describe('searchDateWindow', () => {
  it('ends no later than yesterday in Seoul', () => {
    expect(searchDateWindow(DEFAULT_ANALYTICS_FILTER, NOW)).toEqual({
      startDate: '2026-09-16',
      endDate: '2026-10-13',
      previousStartDate: '2026-08-19',
      previousEndDate: '2026-09-15',
    })
  })
})

describe('getSearchConsoleOverview', () => {
  it('reports not configured without credentials and never calls the API', async () => {
    mocks.getSearchConsoleEnv.mockReturnValue(null)
    await expect(
      getSearchConsoleOverview(member, DEFAULT_ANALYTICS_FILTER, NOW)
    ).resolves.toEqual({
      ok: true,
      data: { configured: false },
    })
    expect(mocks.fetchSearchAnalytics).not.toHaveBeenCalled()
  })

  it('maps totals, series and dimension tables, applying device and path filters', async () => {
    mocks.fetchSearchAnalytics.mockImplementation(
      async (request: { dimensions: string[] }) => {
        const [dimension] = request.dimensions
        if (!dimension) return [{ keys: [], ...metrics }]
        if (dimension === 'page')
          return [
            { keys: ['https://gdgoc.yonsei.ac.kr/ko/session/'], ...metrics },
          ]
        if (dimension === 'device') return [{ keys: ['MOBILE'], ...metrics }]
        return [
          { keys: [dimension === 'date' ? '2026-10-13' : 'gdgoc'], ...metrics },
        ]
      }
    )
    const result = await getSearchConsoleOverview(
      member,
      { ...DEFAULT_ANALYTICS_FILTER, device: 'mobile', path: '/ko' },
      NOW
    )
    if (!result.ok || !result.data.configured) throw new Error('expected data')
    expect(result.data).toMatchObject({
      dataThrough: '2026-10-13',
      totals: metrics,
      previousTotals: metrics,
      series: [{ date: '2026-10-13', ...metrics }],
      queries: [{ query: 'gdgoc', ...metrics }],
      pages: [{ page: '/ko/session', ...metrics }],
      devices: [{ device: 'mobile', ...metrics }],
    })
    expect(mocks.fetchSearchAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        device: 'MOBILE',
        pageContains: '/ko',
        endDate: '2026-10-13',
      })
    )
  })

  it('explains a permission error', async () => {
    mocks.fetchSearchAnalytics.mockRejectedValue(
      new SearchConsoleError(403, 'forbidden')
    )
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      getSearchConsoleOverview(member, DEFAULT_ANALYTICS_FILTER, NOW)
    ).resolves.toMatchObject({
      ok: false,
      message: expect.stringContaining('service account email'),
    })
    consoleError.mockRestore()
  })

  it('explains a quota error', async () => {
    mocks.fetchSearchAnalytics.mockRejectedValue(
      new SearchConsoleError(429, 'quota')
    )
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      getSearchConsoleOverview(member, DEFAULT_ANALYTICS_FILTER, NOW)
    ).resolves.toMatchObject({
      ok: false,
      message: expect.stringContaining('quota'),
    })
    consoleError.mockRestore()
  })

  it('rejects unverified accounts', async () => {
    await expect(
      getSearchConsoleOverview(
        { ...member, role: 'UNVERIFIED' },
        DEFAULT_ANALYTICS_FILTER,
        NOW
      )
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})

describe('getSeoOpportunities', () => {
  it('combines Search Console rows with organic landing engagement', async () => {
    mocks.fetchSearchAnalytics.mockImplementation(
      async (request: { dimensions: string[] }) =>
        request.dimensions.join() === 'query,page'
          ? [
              {
                keys: ['gdgoc', 'https://gdgoc.yonsei.ac.kr/ko'],
                clicks: 1,
                impressions: 500,
                ctr: 0.002,
                position: 1.2,
              },
              {
                keys: ['study group', 'https://gdgoc.yonsei.ac.kr/ko/session'],
                clicks: 2,
                impressions: 80,
                ctr: 0.025,
                position: 11,
              },
            ]
          : [
              {
                keys: ['https://gdgoc.yonsei.ac.kr/ko/session'],
                clicks: 2,
                impressions: 80,
                ctr: 0.025,
                position: 11,
              },
            ]
    )
    mocks.aggregateSessions.mockResolvedValue([
      {
        dimensions: { landingPath: '/ko/session' },
        metrics: {
          users: 9,
          newUsers: 9,
          sessions: 10,
          engagedSessions: 2,
          views: 10,
          engagementMs: 50_000,
          keyEvents: 0,
        },
      },
    ])
    const result = await getSeoOpportunities(
      member,
      DEFAULT_ANALYTICS_FILTER,
      NOW
    )
    if (!result.ok || !result.data.configured) throw new Error('expected data')
    expect(result.data.lowCtr.map((row) => row.query)).toEqual(['gdgoc'])
    expect(result.data.strikingDistance.map((row) => row.query)).toEqual([
      'study group',
    ])
    expect(result.data.lowEngagementLandings).toEqual([
      {
        path: '/ko/session',
        sessions: 10,
        engagementRate: 0.2,
        avgEngagementSeconds: 5,
        impressions: 80,
        clicks: 2,
      },
    ])
    expect(mocks.aggregateSessions).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        dimensions: ['landingPath'],
        filter: expect.objectContaining({ channel: 'Organic Search' }),
      })
    )
  })
})

describe('what the shared cache may hold', () => {
  const reads = (filter: typeof DEFAULT_ANALYTICS_FILTER, userId: string) => {
    const actor: Actor = { ...member, userId }
    return Promise.all([
      getSearchConsoleOverview(actor, filter, NOW),
      getSeoOpportunities(actor, filter, NOW),
      getSearchConsoleTable(actor, 'query', filter, 50, NOW),
    ])
  }

  beforeEach(() => {
    mocks.fetchSearchAnalytics.mockResolvedValue([])
    mocks.aggregateSessions.mockResolvedValue([])
  })

  it('stores reports of the preset ranges', async () => {
    await reads({ ...DEFAULT_ANALYTICS_FILTER, device: 'mobile' }, 'preset')
    expect(mocks.sharedCalls).toHaveBeenCalledTimes(
      mocks.fetchSearchAnalytics.mock.calls.length
    )
  })

  // 공개 페이지의 캐시와 같은 저장소다. 적는 대로 항목이 늘면 공개 캐시를 밀어낸다.
  it.each([
    ['a path', { path: '/ko/anything' }],
    [
      'chosen dates',
      { range: 'custom', from: '2026-09-01', to: '2026-09-02' } as const,
    ],
  ])('never stores a report with %s', async (label, overrides) => {
    await reads({ ...DEFAULT_ANALYTICS_FILTER, ...overrides }, label)
    expect(mocks.fetchSearchAnalytics).toHaveBeenCalled()
    expect(mocks.sharedCalls).not.toHaveBeenCalled()
  })

  it('asks Google for the same table whatever number of rows is wanted', async () => {
    mocks.fetchSearchAnalytics.mockResolvedValue(
      Array.from({ length: 30 }, (_, index) => ({
        keys: [`q${index}`],
        ...metrics,
      }))
    )
    const sizes = []
    for (const limit of [1, 20, 500]) {
      const result = await getSearchConsoleTable(
        { ...member, userId: 'sizes' },
        'query',
        DEFAULT_ANALYTICS_FILTER,
        limit,
        NOW
      )
      if (!result.ok || !result.data.configured)
        throw new Error('expected data')
      sizes.push(result.data.rows.length)
    }
    expect(sizes).toEqual([1, 20, 30])
    const requests = mocks.fetchSearchAnalytics.mock.calls.map(([request]) =>
      JSON.stringify(request)
    )
    expect(new Set(requests).size).toBe(1)
  })
})

// 경로·기간을 바꾸면 캐시에 없어 Google API를 새로 부른다. 사용자별 호출 수를 묶는다.
describe('Search Console read limit', () => {
  it('stops one user after a number of reads a minute without calling Google', async () => {
    mocks.fetchSearchAnalytics.mockResolvedValue([])
    const busy: Actor = { ...member, userId: 'busy' }
    const read = (actor: Actor, path: string) =>
      getSearchConsoleTable(
        actor,
        'query',
        { ...DEFAULT_ANALYTICS_FILTER, path },
        50,
        NOW
      )
    for (let index = 0; index < SEARCH_READS_PER_MINUTE; index += 1) {
      await expect(read(busy, `/p${index}`)).resolves.toMatchObject({
        ok: true,
      })
    }
    mocks.fetchSearchAnalytics.mockClear()

    await expect(read(busy, '/one-more')).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    })
    expect(mocks.fetchSearchAnalytics).not.toHaveBeenCalled()
    await expect(read(member, '/other-user')).resolves.toMatchObject({
      ok: true,
    })
  })
})

describe('getSeoOpportunities while analytics reads are queued', () => {
  it('answers RATE_LIMITED without logging an error', async () => {
    mocks.fetchSearchAnalytics.mockResolvedValue([])
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    let open!: () => void
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const held = Array.from({ length: 23 }, () =>
      withAnalyticsTimeout(() => gate)
    )
    await new Promise((resolve) => setTimeout(resolve, 0))

    await expect(
      getSeoOpportunities(
        { ...member, userId: 'waiting' },
        DEFAULT_ANALYTICS_FILTER,
        NOW
      )
    ).resolves.toEqual({
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Analytics is busy. Try again in a moment.',
    })
    expect(consoleError).not.toHaveBeenCalled()

    open()
    await Promise.all(held)
    consoleError.mockRestore()
  })
})
