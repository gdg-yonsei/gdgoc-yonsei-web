import { describe, expect, it } from 'vitest'
import {
  createMemoryRateLimiter,
  rateLimitKey,
} from '@/lib/server/analytics/collect/rate-limit'

describe('createMemoryRateLimiter', () => {
  it('allows up to the limit per window and resets after it', () => {
    let now = 0
    const limiter = createMemoryRateLimiter({
      limit: 120,
      windowMs: 60_000,
      now: () => now,
    })

    expect(limiter.consume('1.2.3.4', 100)).toBe(true)
    expect(limiter.consume('1.2.3.4', 20)).toBe(true)
    expect(limiter.consume('1.2.3.4', 1)).toBe(false)
    expect(limiter.consume('5.6.7.8', 1)).toBe(true)

    now = 60_000
    expect(limiter.consume('1.2.3.4', 1)).toBe(true)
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

describe('createMemoryRateLimiter pruning', () => {
  // 한 창 안에 키가 많이 쌓이면 지울 것이 없는데도 요청마다 전체를 훑었다.
  it('scans for expired keys at most once per window', () => {
    let now = 0
    const limiter = createMemoryRateLimiter({
      limit: 1,
      windowMs: 60_000,
      now: () => now,
    })
    for (let index = 0; index < 10_050; index += 1) {
      limiter.consume(`key-${index}`, 1)
    }

    const started = performance.now()
    for (let index = 0; index < 20_000; index += 1) {
      limiter.consume('key-0', 1)
    }
    // 요청마다 훑으면 십 초 가까이 걸린다.
    expect(performance.now() - started).toBeLessThan(2_000)

    now = 60_000
    expect(limiter.consume('key-0', 1)).toBe(true)
  })
})
