import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_DAILY_BYTES,
  MAX_DAILY_BYTES_PER_ADDRESS,
} from '@/lib/server/analytics/collect/capacity'
import {
  collectLimits,
  rateLimitKey,
  storageGauge,
} from '@/lib/server/analytics/collect/rate-limit'

vi.mock('@/db', () => ({
  db: { run: async () => ({ meta: { size_after: 0 } }) },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('collectLimits', () => {
  it('lets one address send 120 events a minute', async () => {
    vi.useFakeTimers({ now: new Date('2031-01-01T00:00:00Z') })
    expect(await collectLimits.address('a', 120, 1)).toBe(true)
    expect(await collectLimits.address('a', 1, 1)).toBe(false)
    expect(await collectLimits.address('b', 1, 1)).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(await collectLimits.address('a', 1, 1)).toBe(true)
  })

  it('stops one address at its daily bytes', async () => {
    vi.useFakeTimers({ now: new Date('2031-02-01T00:00:00Z') })
    const send = () =>
      collectLimits.address('bytes', 1, MAX_DAILY_BYTES_PER_ADDRESS)
    expect(await send()).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(await send()).toBe(false)
  })

  it('stops the whole site per minute, per day and per byte', async () => {
    vi.useFakeTimers({ now: new Date('2031-03-01T00:00:00Z') })
    const nextDay = () => vi.advanceTimersByTime(24 * 60 * 60_000)

    expect(await collectLimits.site(3_000, 1)).toBe(true)
    expect(await collectLimits.site(1, 1)).toBe(false)

    nextDay()
    for (let minute = 0; minute < 100; minute += 1) {
      expect(await collectLimits.site(3_000, 1)).toBe(true)
      vi.advanceTimersByTime(60_000)
    }
    expect(await collectLimits.site(1, 1)).toBe(false)

    nextDay()
    expect(await collectLimits.site(1, MAX_DAILY_BYTES)).toBe(true)
    expect(await collectLimits.site(1, 1)).toBe(false)
  })

  // 한도 때문에 버린 요청은 다른 isolate가 받았을 수도 있다.
  it('tells the admin page for a day that the site-wide limit dropped events', async () => {
    vi.useFakeTimers({ now: new Date('2031-04-01T00:00:00Z') })
    expect(await storageGauge.notice(new Date())).toBeNull()
    await collectLimits.site(3_001, 1)
    expect(await storageGauge.notice(new Date())).toBe('dropped')
    vi.advanceTimersByTime(24 * 60 * 60_000)
    expect(await storageGauge.notice(new Date())).toBeNull()
  })

  // 셀 수 없을 때 받으면 누구나 DB를 채울 수 있다. 방문 기록은 잃어도 된다.
  it('refuses while the shared limiter is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(env.RATE_LIMITER, 'get').mockImplementation(() => {
      throw new Error('Durable Object is overloaded')
    })
    expect(await collectLimits.address('down', 1, 1)).toBe(false)
    expect(await collectLimits.site(1, 1)).toBe(false)
  })
})

describe('rateLimitKey', () => {
  it('groups IPv6 addresses by their /64 prefix', () => {
    expect(rateLimitKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(
      '2001:db8:1:2::/64'
    )
    expect(rateLimitKey('2001:DB8:1:2::1')).toBe('2001:db8:1:2::/64')
    expect(rateLimitKey('[2001:db8:1:2::9%eth0]')).toBe('2001:db8:1:2::/64')
    expect(rateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(rateLimitKey('::1')).toBe('0:0:0:0::/64')
    expect(rateLimitKey('2001:db8:1:3::1')).not.toBe(
      rateLimitKey('2001:db8:1:2::1')
    )
  })

  it('keeps IPv4 addresses, also when mapped into IPv6', () => {
    expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7')
    expect(rateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
  })

  it('bounds the length of values that are not addresses', () => {
    expect(rateLimitKey('unknown')).toBe('unknown')
    expect(rateLimitKey('x'.repeat(5_000))).toHaveLength(64)
  })
})
