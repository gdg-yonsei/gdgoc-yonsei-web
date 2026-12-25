/**
 * 분석 기록이 DB 디스크를 채우지 못하게 하는 용량 상한과, 상한에 닿은 사실을 관리자 화면에 알리는 상태.
 * 수집은 로그인 없이 받으므로 양을 정하는 쪽은 보내는 사람이다. 운영이 단일 인스턴스라 상태는 메모리로 충분하다.
 */
import 'server-only'

import { sql } from 'drizzle-orm'
import { db } from '@/db'
import { selectRows } from '@/lib/server/analytics/queries/sql'
import { logger } from '@/lib/server/logger'

const DAY_MS = 24 * 60 * 60 * 1000
const MEASURE_INTERVAL_MS = 10 * 60 * 1000

/** 하루에 저장하는 양(어림값). 페이지 조회 2만 번쯤이다. 평소 방문은 하루 수백 번이다. */
export const MAX_DAILY_BYTES = 200 * 1024 ** 2
/** 분석 표 세 개와 인덱스의 전체 크기. 닿으면 정리할 때까지 수집을 멈춘다. */
export const MAX_STORED_BYTES = 5 * 1024 ** 3
const ALMOST_FULL = 0.8

/** 배치 하나가 차지할 용량의 어림값. 경로는 세션·조회·인덱스에 거듭 저장되고 행마다 고정 비용이 있다. */
export function storageCost(bodyBytes: number, events: number): number {
  return bodyBytes * 2 + events * 400
}

export type StorageNotice = 'full' | 'almost-full' | 'dropped'

export type StorageGauge = {
  isFull(now: Date): Promise<boolean>
  /** 한도 때문에 이벤트를 버렸다고 적는다. */
  noteDropped(now: Date): void
  /** 관리자에게 알릴 것. 없으면 `null`이다. */
  notice(now: Date): Promise<StorageNotice | null>
}

async function measureTables(): Promise<number> {
  const [row] = await selectRows<{ bytes: number }>(
    db,
    sql`SELECT (pg_total_relation_size('analytics_sessions') + pg_total_relation_size('analytics_page_views')
      + pg_total_relation_size('analytics_events'))::float8 AS bytes`
  )
  return row?.bytes ?? 0
}

export function createStorageGauge(options: {
  limit: number
  measure?: () => Promise<number>
}): StorageGauge {
  const { limit, measure = measureTables } = options
  let measuredAt = Number.NEGATIVE_INFINITY
  let bytes = Promise.resolve(0)
  let droppedAt = Number.NEGATIVE_INFINITY

  // 크기는 10분에 한 번만 잰다. 재지 못하면 수집을 막지 않고 다음 차례에 다시 잰다.
  function read(now: Date): Promise<number> {
    if (now.getTime() - measuredAt >= MEASURE_INTERVAL_MS) {
      measuredAt = now.getTime()
      bytes = measure().catch((error: unknown) => {
        logger.error('analytics.capacity', error)
        return 0
      })
    }
    return bytes
  }

  return {
    async isFull(now) {
      return (await read(now)) >= limit
    },
    noteDropped(now) {
      droppedAt = now.getTime()
    },
    async notice(now) {
      const used = await read(now)
      if (used >= limit) return 'full'
      if (used >= limit * ALMOST_FULL) return 'almost-full'
      return now.getTime() - droppedAt < DAY_MS ? 'dropped' : null
    },
  }
}

let storageGauge: StorageGauge | null = null

export function getStorageGauge(): StorageGauge {
  storageGauge ??= createStorageGauge({ limit: MAX_STORED_BYTES })
  return storageGauge
}
