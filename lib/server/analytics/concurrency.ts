/**
 * 한 isolate에서 동시에 도는 DB 작업 수를 제한한다. isolate끼리는 세지 않는다. D1이 쿼리를 하나씩 실행하므로, 한 사람이
 * 한꺼번에 보낸 무거운 읽기가 줄을 길게 채우지 못하게 하는 것이 목적이다.
 */
import 'server-only'

import { createLeases } from '@/lib/server/leases'

export type ConcurrencyLimiter = {
  /** 자리가 나면 반납 함수를 돌려준다. 기다리는 줄까지 차 있으면 기다리지 않고 `null`이다. */
  acquire(): Promise<(() => void) | null>
}

const POLL_MS = 25
/** 기다리는 요청이 줄에 있다고 보는 시간. 살아 있는 동안 `POLL_MS`마다 다시 선다. */
const WAITER_MS = 1_000

export function createConcurrencyLimiter(options: {
  limit: number
  maxWaiting: number
  /** 반납되지 않은 자리를 비우는 시간. 작업이 정상으로 걸릴 수 있는 시간보다 길어야 한다. */
  maxHoldMs: number
}): ConcurrencyLimiter {
  const { limit, maxWaiting, maxHoldMs } = options
  const running = createLeases()
  const waiting = createLeases()

  return {
    async acquire() {
      if (running.count() >= limit && waiting.count() >= maxWaiting) return null
      // 반납하는 요청이 깨워 주기를 기다리지 않는다. Workers에서는 그 요청이 취소되면 영영 깨어나지 못한다.
      while (running.count() >= limit) {
        const leave = waiting.hold(WAITER_MS)
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        leave()
      }
      return running.hold(maxHoldMs)
    },
  }
}
