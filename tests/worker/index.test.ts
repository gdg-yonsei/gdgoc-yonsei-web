import { describe, expect, it, vi } from 'vitest'

const { runDailyMaintenance, vinextFetch } = vi.hoisted(() => ({
  runDailyMaintenance: vi.fn(async () => {}),
  vinextFetch: vi.fn(),
}))
vi.mock('vinext/server/fetch-handler', () => ({
  default: { fetch: vinextFetch },
  CacheMetadata: 'durable object',
}))
vi.mock('@/lib/server/maintenance', () => ({ runDailyMaintenance }))

import * as worker from '@/worker'

describe('worker entry', () => {
  it('runs the daily maintenance for the cron time and waits for it', async () => {
    let finish = () => {}
    runDailyMaintenance.mockReturnValueOnce(
      new Promise<void>((resolve) => (finish = resolve))
    )
    const scheduledTime = Date.parse('2026-12-25T18:17:00Z')
    let done = false
    const run = worker.default.scheduled({ scheduledTime }).then(() => {
      done = true
    })
    await vi.waitFor(() =>
      expect(runDailyMaintenance).toHaveBeenCalledWith(new Date(scheduledTime))
    )
    expect(done).toBe(false)
    finish()
    await run
  })

  it('keeps the vinext handler and the Response Store exports', () => {
    expect(worker.default.fetch).toBe(vinextFetch)
    expect(worker).toHaveProperty('CacheMetadata')
  })
})
