import { beforeEach, describe, expect, it, vi } from 'vitest'

const testDb = vi.hoisted((): { current: unknown } => ({ current: null }))
vi.mock('@/db', () => ({
  get db() {
    return testDb.current
  },
}))

import { createAnalyticsTestDb } from '@/tests/helpers/analytics-test-db'
import { createStorageGauge } from '@/lib/server/analytics/collect/capacity'

const START = new Date('2026-10-14T05:00:00Z')
const minutesLater = (minutes: number) =>
  new Date(START.getTime() + minutes * 60_000)

describe('createStorageGauge', () => {
  let bytes = 0
  const measure = vi.fn(async () => bytes)
  const gauge = () => createStorageGauge({ limit: 1_000, measure })

  beforeEach(() => {
    bytes = 0
    measure.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  it('measures the real tables by default', async () => {
    const { db } = await createAnalyticsTestDb()
    testDb.current = db
    await expect(createStorageGauge({ limit: 1 }).isFull(START)).resolves.toBe(
      true
    )
    await expect(
      createStorageGauge({ limit: 1024 ** 3 }).isFull(START)
    ).resolves.toBe(false)
  })

  it('measures at most once in ten minutes, however many ask', async () => {
    const storage = gauge()
    await Promise.all([storage.isFull(START), storage.isFull(START)])
    await storage.isFull(minutesLater(9))
    expect(measure).toHaveBeenCalledTimes(1)
    bytes = 1_000
    await expect(storage.isFull(minutesLater(10))).resolves.toBe(true)
    expect(measure).toHaveBeenCalledTimes(2)
  })

  it('keeps collecting when the size cannot be read', async () => {
    measure.mockRejectedValueOnce(new Error('timeout'))
    await expect(gauge().isFull(START)).resolves.toBe(false)
  })

  it('warns when the tables are almost full, full, or a limit dropped events today', async () => {
    const storage = gauge()
    bytes = 799
    await expect(storage.notice(START)).resolves.toBeNull()

    storage.noteDropped(minutesLater(1))
    await expect(storage.notice(minutesLater(2))).resolves.toBe('dropped')
    await expect(storage.notice(minutesLater(24 * 60 + 2))).resolves.toBeNull()

    bytes = 800
    await expect(storage.notice(minutesLater(24 * 60 + 20))).resolves.toBe(
      'almost-full'
    )
    bytes = 1_000
    await expect(storage.notice(minutesLater(24 * 60 + 40))).resolves.toBe(
      'full'
    )
  })
})
