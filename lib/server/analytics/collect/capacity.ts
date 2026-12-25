/**
 * 분석 기록이 DB 디스크를 채우지 못하게 하는 용량 상한과, 상한에 닿은 사실을 관리자 화면에 알리는 상태.
 * 수집은 로그인 없이 받으므로 양을 정하는 쪽은 보내는 사람이다. 운영이 단일 인스턴스라 상태는 메모리로 충분하다.
 */
import 'server-only'

import { sql } from 'drizzle-orm'
import { db } from '@/db'
import { logger } from '@/lib/server/logger'

const DAY_MS = 24 * 60 * 60 * 1000
const MEASURE_INTERVAL_MS = 10 * 60 * 1000

/** 하루에 저장하는 양(어림값). 페이지 조회 4만 번쯤이다. 평소 방문은 하루 수백 번이다. */
export const MAX_DAILY_BYTES = 200 * 1024 ** 2
/** 그중 주소 하나가 쓸 수 있는 양. 한 곳에서 보낸 가짜 방문이 하루치를 다 써 모든 방문 기록을 멈추지 못하게 한다. */
export const MAX_DAILY_BYTES_PER_ADDRESS = MAX_DAILY_BYTES / 10
/** DB 전체 크기의 상한. 닿으면 정리할 때까지 수집을 멈춘다. D1 데이터베이스는 10GB를 넘을 수 없다. */
export const MAX_STORED_BYTES = 5 * 1024 ** 3
const ALMOST_FULL = 0.8

/**
 * 배치 하나가 차지할 용량의 어림값. 경로는 세션·조회·인덱스에 거듭 저장되고 행마다 고정 비용이 있다.
 * 받은 본문이 아니라 검증을 거친 이벤트로 잰다. 스키마가 버리는 값으로 부풀린 본문이 예산을 쓰지 않는다.
 */
export function storageCost(events: readonly unknown[]): number {
  return Buffer.byteLength(JSON.stringify(events)) * 2 + events.length * 400
}

export type StorageNotice = 'full' | 'almost-full' | 'dropped'

export type StorageGauge = {
  isFull(now: Date): Promise<boolean>
  /** 한도 때문에 이벤트를 버렸다고 적는다. */
  noteDropped(now: Date): void
  /** 관리자에게 알릴 것. 없으면 `null`이다. */
  notice(now: Date): Promise<StorageNotice | null>
}

// D1은 표마다의 크기를 알려 주지 않고, 조회 결과마다 DB 전체 크기를 붙여 준다. 분석이 아닌 표는 수 MB라 차이가 없다.
async function measureDatabase(): Promise<number> {
  const { meta } = await db.run(sql`select 1`)
  return meta.size_after
}

export function createStorageGauge(options: {
  limit: number
  measure?: () => Promise<number>
}): StorageGauge {
  const { limit, measure = measureDatabase } = options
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
