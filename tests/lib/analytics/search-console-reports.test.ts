import { beforeEach, describe, expect, it, vi } from 'vitest'

const { querySearchAnalytics } = vi.hoisted(() => ({
  querySearchAnalytics: vi.fn(),
}))
vi.mock('@/lib/server/analytics/search-console/client', () => ({
  querySearchAnalytics,
}))
vi.mock('@/lib/server/env', () => ({
  getSearchConsoleEnv: () => ({
    clientEmail: 'a',
    privateKey: 'k',
    siteUrl: 's',
  }),
}))

import {
  MAX_LOCAL_REPORTS,
  fetchLocalSearchAnalytics,
} from '@/lib/server/analytics/search-console/reports'

const request = (pageContains: string) => ({
  startDate: '2026-09-01',
  endDate: '2026-09-02',
  dimensions: ['query' as const],
  rowLimit: 1,
  pageContains,
})

beforeEach(() => {
  querySearchAnalytics.mockReset()
  querySearchAnalytics.mockResolvedValue([])
})

describe('fetchLocalSearchAnalytics', () => {
  it('answers a repeated request from memory for six hours', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-14T05:00:00Z') })
    await fetchLocalSearchAnalytics(request('/repeat'))
    await fetchLocalSearchAnalytics(request('/repeat'))
    expect(querySearchAnalytics).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-10-14T11:00:01Z'))
    await fetchLocalSearchAnalytics(request('/repeat'))
    expect(querySearchAnalytics).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('keeps only the most recently used reports', async () => {
    await fetchLocalSearchAnalytics(request('/used'))
    await fetchLocalSearchAnalytics(request('/unused'))
    for (let index = 0; index < MAX_LOCAL_REPORTS - 1; index += 1) {
      await fetchLocalSearchAnalytics(request('/used'))
      await fetchLocalSearchAnalytics(request(`/other-${index}`))
    }
    querySearchAnalytics.mockClear()

    await fetchLocalSearchAnalytics(request('/used'))
    expect(querySearchAnalytics).not.toHaveBeenCalled()
    await fetchLocalSearchAnalytics(request('/unused'))
    expect(querySearchAnalytics).toHaveBeenCalledTimes(1)
  })

  it('does not remember a failure', async () => {
    querySearchAnalytics.mockRejectedValueOnce(new Error('quota'))
    await expect(fetchLocalSearchAnalytics(request('/fail'))).rejects.toThrow()
    await expect(fetchLocalSearchAnalytics(request('/fail'))).resolves.toEqual(
      []
    )
  })
})
