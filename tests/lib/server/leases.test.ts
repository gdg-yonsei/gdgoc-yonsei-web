import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConcurrencyLimiter } from '@/lib/server/analytics/concurrency'
import { createLeases } from '@/lib/server/leases'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createLeases', () => {
  it('counts what is held, by owner or all, and gives it back once', () => {
    const leases = createLeases()
    const release = leases.hold(1_000, 'a')
    leases.hold(1_000, 'b')
    expect([leases.count(), leases.count('a')]).toEqual([2, 1])
    release()
    release()
    expect([leases.count(), leases.count('a')]).toEqual([1, 0])
  })

  // 끊긴 요청의 finally는 Workers에서 실행되지 않을 수 있다.
  it('frees a place nobody gave back once its time is over', () => {
    const leases = createLeases()
    leases.hold(1_000)
    vi.advanceTimersByTime(999)
    expect(leases.count()).toBe(1)
    vi.advanceTimersByTime(1)
    expect(leases.count()).toBe(0)
  })
})

describe('createConcurrencyLimiter', () => {
  const open = () =>
    createConcurrencyLimiter({ limit: 1, maxWaiting: 1, maxHoldMs: 5_000 })

  it('waits for a free place and turns away what does not fit in the queue', async () => {
    const limiter = open()
    const release = await limiter.acquire()
    const waiting = limiter.acquire()
    await expect(limiter.acquire()).resolves.toBeNull()
    release!()
    await vi.advanceTimersByTimeAsync(25)
    await expect(waiting).resolves.toBeTypeOf('function')
  })

  it('works again after the holder disappeared', async () => {
    const limiter = open()
    await limiter.acquire()
    const waiting = limiter.acquire()
    await vi.advanceTimersByTimeAsync(5_025)
    await expect(waiting).resolves.toBeTypeOf('function')
  })

  it('never runs more than the limit when several wake up together', async () => {
    const limiter = createConcurrencyLimiter({
      limit: 1,
      maxWaiting: 5,
      maxHoldMs: 60_000,
    })
    const first = await limiter.acquire()
    let running = 0
    for (let i = 0; i < 5; i += 1) {
      void limiter.acquire().then(() => (running += 1))
    }
    first!()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(running).toBe(1)
  })
})
