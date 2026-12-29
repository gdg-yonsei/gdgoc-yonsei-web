// 이 isolate만 보는 호출 제한. 공유 제한을 부를 수 없을 때 대신 쓴다.
import {
  consumeWindows,
  emptyRateState,
  type RateDecision,
  type RateState,
  type RateWindow,
} from './windows'

// 키가 많이 쌓이면 지난 창을 한 번에 비워 메모리가 계속 늘지 않게 한다.
const PRUNE_THRESHOLD = 10_000
const PRUNE_INTERVAL_MS = 60_000

export function createMemoryRateLimits() {
  const states = new Map<string, RateState>()
  let nextPruneAt = 0

  return {
    consume(
      key: string,
      requests: readonly RateWindow[],
      now = Date.now()
    ): RateDecision {
      // 키가 몰릴 때 요청마다 전체를 훑지 않는다.
      if (states.size > PRUNE_THRESHOLD && now >= nextPruneAt) {
        for (const [stored, { windows }] of states) {
          if ([...windows.values()].every(({ endsAt }) => now >= endsAt)) {
            states.delete(stored)
          }
        }
        nextPruneAt = now + PRUNE_INTERVAL_MS
      }

      const state = states.get(key) ?? emptyRateState()
      states.set(key, state)
      const { allowed, retryAfterMs } = consumeWindows(state, requests, now)
      return { allowed, retryAfterMs }
    },
  }
}
