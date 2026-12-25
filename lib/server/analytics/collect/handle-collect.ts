/**
 * 수집 요청 처리 순서: 출처 → 크기 → 스키마 → 봇 → 속도 제한(주소별, 사이트 전체) → 용량 상한 → 저장(동시 실행 제한) →
 * 응답 뒤 정리.
 * 거부 이유를 드러내지 않고 항상 204를 돌려줘 트래커가 재시도하지 않게 한다(중복보다 손실을 택함).
 */
import 'server-only'

import type { NextRequest } from 'next/server'
import { MAX_BODY_BYTES } from '@/lib/analytics/constants'
import { hasApprovedSession } from '@/lib/server/admin-route-exists'
import { runAfterResponse } from '@/lib/server/after-response'
import {
  getStorageGauge,
  storageCost,
  type StorageGauge,
} from '@/lib/server/analytics/collect/capacity'
import {
  GLOBAL_RATE_LIMIT_KEY,
  getCollectByteLimiters,
  getCollectGlobalRateLimiters,
  getCollectRateLimiter,
  getCollectSlots,
  rateLimitKey,
  type RateLimiter,
} from '@/lib/server/analytics/collect/rate-limit'
import { claimMaintenanceSlot } from '@/lib/server/analytics/collect/retention'
import { analyticsBatchSchema } from '@/lib/server/analytics/collect/schema'
import { storeAnalyticsBatch } from '@/lib/server/analytics/collect/store'
import {
  isBotUserAgent,
  parseUserAgent,
} from '@/lib/server/analytics/collect/user-agent'
import type { ConcurrencyLimiter } from '@/lib/server/analytics/concurrency'
import { getClientAddress } from '@/lib/server/client-address'
import { getSiteEnv } from '@/lib/server/env'
import { logger } from '@/lib/server/logger'
import { runDailyMaintenance } from '@/lib/server/maintenance'

/** 테스트에서 저장·제한·로그인 확인을 바꿔 끼울 수 있게 모았다. */
export type CollectDependencies = {
  store: typeof storeAnalyticsBatch
  rateLimiter: RateLimiter
  globalRateLimiters: RateLimiter[]
  byteLimiters: { address: RateLimiter; site: RateLimiter }
  storage: Pick<StorageGauge, 'isFull' | 'noteDropped'>
  slots: ConcurrencyLimiter
  isInternal: (request: NextRequest) => Promise<boolean>
  now: () => Date
}

function defaultDependencies(): CollectDependencies {
  return {
    store: storeAnalyticsBatch,
    rateLimiter: getCollectRateLimiter(),
    globalRateLimiters: getCollectGlobalRateLimiters(),
    byteLimiters: getCollectByteLimiters(),
    storage: getStorageGauge(),
    slots: getCollectSlots(),
    isInternal: hasApprovedSession,
    now: () => new Date(),
  }
}

function noContent() {
  return new Response(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store' },
  })
}

// 프록시 뒤에서 사이트 주소와 요청 호스트가 다를 수 있어 Host 헤더와 같은 출처도 허용한다.
function isSameOrigin(request: NextRequest, siteOrigin: string) {
  const origin = request.headers.get('origin')
  if (!origin) return request.headers.get('sec-fetch-site') === 'same-origin'
  if (origin === siteOrigin) return true
  const host =
    request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  try {
    return host !== null && new URL(origin).host === host
  } catch {
    return false
  }
}

let nextLimitWarningAt = 0

// 전체 한도가 차면 실제 방문 기록도 버려진다. 응답은 204라 겉으로 드러나지 않으므로 분당 한 번 로그를 남긴다.
function warnDropped(message: string, now: Date) {
  if (now.getTime() < nextLimitWarningAt) return
  nextLimitWarningAt = now.getTime() + 60_000
  logger.warn('analytics.collect', `${message}; dropping events`)
}

/** 상한을 넘으면 나머지를 받지 않고 `null`을 돌려준다. Content-Length가 없거나 틀려도 본문을 메모리에 쌓지 않는다. */
async function readBody(request: NextRequest): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const bytes = new Uint8Array(MAX_BODY_BYTES)
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.byteLength > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {})
      return null
    }
    bytes.set(value, size)
    size += value.byteLength
  }
  return new TextDecoder().decode(bytes.subarray(0, size))
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

function runMaintenanceOnceADay(now: Date) {
  if (claimMaintenanceSlot(now))
    runAfterResponse('maintenance', () => runDailyMaintenance(now))
}

/** `/api/pulse`의 본체. 항상 204 응답을 돌려준다. */
export async function handleCollectRequest(
  request: NextRequest,
  dependencies: CollectDependencies = defaultDependencies()
): Promise<Response> {
  const siteOrigin = new URL(getSiteEnv().NEXT_PUBLIC_SITE_URL).origin
  if (!isSameOrigin(request, siteOrigin)) return noContent()

  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return noContent()
  }
  const body = await readBody(request)
  if (body === null) return noContent()

  const parsed = analyticsBatchSchema.safeParse(parseJson(body))
  if (!parsed.success) return noContent()

  const userAgent = request.headers.get('user-agent')
  if (isBotUserAgent(userAgent)) return noContent()

  const { events } = parsed.data
  const cost = storageCost(events)
  const address = rateLimitKey(getClientAddress(request.headers) ?? 'unknown')
  if (
    !dependencies.rateLimiter.consume(address, events.length) ||
    !dependencies.byteLimiters.address.consume(address, cost)
  ) {
    return noContent()
  }

  const now = dependencies.now()
  if (
    !dependencies.globalRateLimiters.every((limiter) =>
      limiter.consume(GLOBAL_RATE_LIMIT_KEY, events.length)
    ) ||
    !dependencies.byteLimiters.site.consume(GLOBAL_RATE_LIMIT_KEY, cost)
  ) {
    dependencies.storage.noteDropped(now)
    warnDropped('Site-wide event limit reached', now)
    return noContent()
  }

  if (await dependencies.storage.isFull(now)) {
    warnDropped('Analytics tables reached their size limit', now)
    // 오래된 기록을 지우는 정리는 수집을 멈춘 동안에도 돌아야 한다.
    runMaintenanceOnceADay(now)
    return noContent()
  }

  // 저장이 밀리면 기다리는 줄까지만 받고 나머지는 버린다. 수집이 DB 연결을 다 차지하지 않게 한다.
  const release = await dependencies.slots.acquire()
  if (!release) return noContent()

  let internal: Promise<boolean> | null = null
  try {
    await dependencies.store(events, {
      now,
      siteHost: new URL(siteOrigin).hostname,
      userAgent: parseUserAgent(userAgent ?? ''),
      // 로그인 확인이 실패해도 방문 기록은 남긴다. 내부 표시만 빠진다.
      resolveIsInternal: () =>
        (internal ??= dependencies.isInternal(request).catch(() => false)),
    })
  } catch (error) {
    logger.error('analytics.collect', error, { events: events.length })
  } finally {
    release()
  }

  runMaintenanceOnceADay(now)
  return noContent()
}
