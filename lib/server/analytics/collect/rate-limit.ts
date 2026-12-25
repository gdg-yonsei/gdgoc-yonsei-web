/** 공개 수집 엔드포인트의 IP별·사이트 전체 고정 창 제한. 운영이 단일 인스턴스라 메모리로 충분하다. IP는 키로만 쓰고 저장하지 않는다. */
import 'server-only'

import { isIPv6 } from 'node:net'
import {
  MAX_DAILY_BYTES,
  MAX_DAILY_BYTES_PER_ADDRESS,
} from '@/lib/server/analytics/collect/capacity'
import { createConcurrencyLimiter } from '@/lib/server/analytics/concurrency'

/** `consume`은 비용을 차감하고 한도 안이면 true를 돌려준다. */
export type RateLimiter = { consume(key: string, cost: number): boolean }

// 키가 많이 쌓이면 지난 창을 한 번에 비워 메모리가 계속 늘지 않게 한다.
const PRUNE_THRESHOLD = 10_000

export function createMemoryRateLimiter(options: {
  limit: number
  windowMs: number
  now?: () => number
}): RateLimiter {
  const { limit, windowMs, now = Date.now } = options
  const windows = new Map<string, { startedAt: number; count: number }>()
  let nextPruneAt = 0

  return {
    consume(key, cost) {
      const current = now()
      if (windows.size > PRUNE_THRESHOLD && current >= nextPruneAt) {
        for (const [storedKey, window] of windows) {
          if (current - window.startedAt >= windowMs) windows.delete(storedKey)
        }
        // 한 창이 지나기 전에는 더 지울 것이 없다. 키가 몰릴 때 요청마다 전체를 훑지 않는다.
        nextPruneAt = current + windowMs
      }

      const window = windows.get(key)
      if (!window || current - window.startedAt >= windowMs) {
        windows.set(key, { startedAt: current, count: cost })
        return cost <= limit
      }
      window.count += cost
      return window.count <= limit
    },
  }
}

const MAX_KEY_LENGTH = 64

/**
 * 제한 키로 쓸 주소. IPv6는 한 사용자가 /64 대역 전체를 쓰므로 앞 64비트로 묶는다.
 * 주소가 아닌 값(`unknown`, 조작된 헤더)은 길이만 자른다.
 */
export function rateLimitKey(address: string): string {
  const value = address
    .trim()
    .slice(0, MAX_KEY_LENGTH)
    .replace(/^\[|\]$/g, '')
    .split('%', 1)[0]!
    .toLowerCase()
  if (!isIPv6(value)) return value

  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value)
  if (mapped) return mapped[1]!

  // `::`는 0인 묶음을 줄인 표기다. 끝의 IPv4 표기(a.b.c.d)는 묶음 두 개를 차지한다.
  const [head = '', tail] = value.split('::')
  const groups = head.split(':').filter(Boolean)
  if (tail !== undefined) {
    const tailGroups = tail.split(':').filter(Boolean)
    const tailSize = tailGroups.length + (tail.includes('.') ? 1 : 0)
    groups.push(
      ...Array.from({ length: 8 - groups.length - tailSize }, () => '0'),
      ...tailGroups
    )
  }
  const prefix = groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
  return `${prefix.join(':')}::/64`
}

let collectRateLimiter: RateLimiter | null = null

/** IP당 분당 120 이벤트. 일반 방문은 분당 수십 개를 넘지 않는다. */
export function getCollectRateLimiter(): RateLimiter {
  collectRateLimiter ??= createMemoryRateLimiter({
    limit: 120,
    windowMs: 60_000,
  })
  return collectRateLimiter
}

/** 사이트 전체 한도의 키. 주소와 무관하게 하나만 쓴다. */
export const GLOBAL_RATE_LIMIT_KEY = 'all'

let collectGlobalRateLimiters: RateLimiter[] | null = null

/**
 * 주소와 무관한 사이트 전체 한도: 분당 3,000 이벤트, 하루 300,000 이벤트.
 * 주소를 바꿔 가며 보내도 저장량이 이 안에 머문다. 평소 방문은 하루 수천 이벤트다.
 */
export function getCollectGlobalRateLimiters(): RateLimiter[] {
  collectGlobalRateLimiters ??= [
    createMemoryRateLimiter({ limit: 3_000, windowMs: 60_000 }),
    createMemoryRateLimiter({
      limit: 300_000,
      windowMs: 24 * 60 * 60 * 1000,
    }),
  ]
  return collectGlobalRateLimiters
}

let collectByteLimiters: { address: RateLimiter; site: RateLimiter } | null =
  null

/** 하루에 저장하는 양(주소별, 사이트 전체). 이벤트 수가 적어도 긴 값으로 채워 보내면 용량은 빨리 는다. */
export function getCollectByteLimiters() {
  const windowMs = 24 * 60 * 60 * 1000
  collectByteLimiters ??= {
    address: createMemoryRateLimiter({
      limit: MAX_DAILY_BYTES_PER_ADDRESS,
      windowMs,
    }),
    site: createMemoryRateLimiter({ limit: MAX_DAILY_BYTES, windowMs }),
  }
  return collectByteLimiters
}

let collectSlots: ReturnType<typeof createConcurrencyLimiter> | null = null

/** 수집 트랜잭션은 한 번에 4개까지만 돈다(풀은 10개). 200개까지 기다리고 그 이상은 버린다. */
export function getCollectSlots() {
  collectSlots ??= createConcurrencyLimiter({ limit: 4, maxWaiting: 200 })
  return collectSlots
}
