import { describe, expect, it } from 'vitest'
import { createMemoryRateLimits } from '@/lib/server/rate-limit/memory'
import {
  consumeWindows,
  emptyRateState,
  type RateWindow,
} from '@/lib/server/rate-limit/windows'

const window = (extra: Partial<RateWindow> = {}): RateWindow => ({
  name: 'minute',
  limit: 120,
  windowMs: 60_000,
  cost: 1,
  ...extra,
})

describe('consumeWindows', () => {
  it('allows up to the limit per window and resets after it', () => {
    const state = emptyRateState()
    const consume = (cost: number, now: number) =>
      consumeWindows(state, [window({ cost })], now)

    expect(consume(100, 0).allowed).toBe(true)
    expect(consume(20, 1_000).allowed).toBe(true)
    expect(consume(1, 15_000)).toMatchObject({
      allowed: false,
      retryAfterMs: 45_000,
    })
    expect(consume(1, 60_000).allowed).toBe(true)
  })

  // 저장소에 쓰는 횟수는 돈이고, 몰려오는 요청이 정한다. 넘긴 뒤에는 쓸 것이 없어야 한다.
  it('changes nothing once a window is over its limit', () => {
    const state = emptyRateState()
    const consume = () => consumeWindows(state, [window({ limit: 1 })], 5)
    expect(consume()).toMatchObject({ allowed: true, changed: true })
    expect(consume()).toMatchObject({ allowed: false, changed: true })
    expect(state.rejectedAt).toBe(5)
    expect(consume()).toMatchObject({ allowed: false, changed: false })
  })

  it('does not charge the windows after the one that refuses', () => {
    const state = emptyRateState()
    consumeWindows(
      state,
      [window({ limit: 0 }), window({ name: 'day', cost: 7 })],
      0
    )
    expect(state.windows.has('day')).toBe(false)
  })

  it('refuses new names instead of growing without a bound, until old windows end', () => {
    const state = emptyRateState()
    const consume = (name: string, now: number) =>
      consumeWindows(state, [window({ name })], now).allowed
    for (let i = 0; i < 100; i += 1) expect(consume(`/${i}`, 0)).toBe(true)
    expect(consume('/new', 1)).toBe(false)
    expect(consume('/5', 1)).toBe(true)
    expect(consume('/new', 60_000)).toBe(true)
    expect(state.windows.size).toBe(1)
  })
})

describe('createMemoryRateLimits', () => {
  it('counts each key on its own', () => {
    const limits = createMemoryRateLimits()
    const only = [window({ limit: 1 })]
    expect(limits.consume('a', only, 0).allowed).toBe(true)
    expect(limits.consume('a', only, 0).allowed).toBe(false)
    expect(limits.consume('b', only, 0).allowed).toBe(true)
  })

  // 한 창 안에 키가 많이 쌓이면 지울 것이 없는데도 요청마다 전체를 훑었다.
  it('scans for expired keys at most once per minute', () => {
    const limits = createMemoryRateLimits()
    const only = [window({ limit: 1 })]
    for (let i = 0; i < 10_050; i += 1) limits.consume(`key-${i}`, only, 0)

    const started = performance.now()
    for (let i = 0; i < 20_000; i += 1) limits.consume('key-0', only, 0)
    // 요청마다 훑으면 십 초 가까이 걸린다.
    expect(performance.now() - started).toBeLessThan(2_000)

    expect(limits.consume('key-0', only, 60_000).allowed).toBe(true)
  })
})
