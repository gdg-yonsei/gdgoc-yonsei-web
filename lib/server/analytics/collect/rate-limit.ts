/**
 * 공개 수집 엔드포인트의 주소별·사이트 전체 고정 창 제한. 주소는 키로만 쓰고 저장하지 않는다.
 * 공유 제한을 부를 수 없으면 기록을 버린다. 방문 기록은 잃어도 되지만, 한도 없이 받으면 DB가 찬다.
 */
import 'server-only'

import { isIPv6 } from 'node:net'
import {
  MAX_DAILY_BYTES,
  MAX_DAILY_BYTES_PER_ADDRESS,
  MAX_STORED_BYTES,
  createStorageGauge,
} from '@/lib/server/analytics/collect/capacity'
import { createConcurrencyLimiter } from '@/lib/server/analytics/concurrency'
import { logger } from '@/lib/server/logger'
import { consumeShared, lastRejectedAt } from '@/lib/server/rate-limit'
import type { RateWindow } from '@/lib/server/rate-limit/windows'

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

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

const SITE = ['collect-site', 'all'] as const

async function isAllowed(
  scope: string,
  key: string,
  windows: RateWindow[]
): Promise<boolean> {
  try {
    return (await consumeShared(scope, key, windows)).allowed
  } catch (error) {
    logger.error('analytics.rate-limit', error, { scope })
    return false
  }
}

export type CollectLimits = {
  /** 주소 하나: 분당 120 이벤트(일반 방문은 분당 수십 개를 넘지 않는다)와 하루에 저장하는 양. */
  address(address: string, events: number, bytes: number): Promise<boolean>
  /**
   * 주소와 무관한 사이트 전체: 분당 3,000 이벤트, 하루 300,000 이벤트, 하루에 저장하는 양. 주소를 바꿔 가며
   * 보내도 저장량이 이 안에 머문다. 이벤트 수가 적어도 긴 값으로 채워 보내면 용량은 빨리 는다.
   * 모든 수집 요청이 객체 하나로 모이므로, 주소별 한도를 통과한 요청만 부른다.
   */
  site(events: number, bytes: number): Promise<boolean>
}

export const collectLimits: CollectLimits = {
  address: (address, events, bytes) =>
    isAllowed('collect', address, [
      { name: 'events', limit: 120, windowMs: MINUTE_MS, cost: events },
      {
        name: 'bytes',
        limit: MAX_DAILY_BYTES_PER_ADDRESS,
        windowMs: DAY_MS,
        cost: bytes,
      },
    ]),
  site: (events, bytes) =>
    isAllowed(...SITE, [
      { name: 'minute', limit: 3_000, windowMs: MINUTE_MS, cost: events },
      { name: 'day', limit: 300_000, windowMs: DAY_MS, cost: events },
      { name: 'bytes', limit: MAX_DAILY_BYTES, windowMs: DAY_MS, cost: bytes },
    ]),
}

/** 사이트 전체 한도가 최근 24시간 안에 찬 때. 버린 요청은 어느 isolate에서든 생기므로 공유 제한에 묻는다. */
async function siteLimitReachedAt(): Promise<number | null> {
  try {
    return await lastRejectedAt(...SITE)
  } catch (error) {
    logger.error('analytics.rate-limit', error, { scope: SITE[0] })
    return null
  }
}

export const storageGauge = createStorageGauge({
  limit: MAX_STORED_BYTES,
  droppedAt: siteLimitReachedAt,
})

let collectSlots: ReturnType<typeof createConcurrencyLimiter> | null = null

/** 한 isolate는 한 번에 4묶음까지만 저장한다. 200묶음까지 기다리고 그 이상은 버린다. */
export function getCollectSlots() {
  collectSlots ??= createConcurrencyLimiter({
    limit: 4,
    maxWaiting: 200,
    maxHoldMs: MINUTE_MS,
  })
  return collectSlots
}
