/**
 * Node에는 workerd의 `cloudflare:workers`가 없다. DB가 필요한 테스트는 `vi.mock('@/db')`로 테스트 DB를 넘긴다.
 * 호출 제한은 같은 규칙을 메모리에서 돌린다. 진짜 Durable Object는 rate-limit/durable-object.test.ts가 확인한다.
 */
import {
  consumeWindows,
  emptyRateState,
  type RateState,
} from '@/lib/server/rate-limit/windows'

export class DurableObject {
  constructor(protected ctx: DurableObjectState) {}
}

const states = new Map<string, RateState>()
const idOf = (id: string) => ({ toString: () => id }) as DurableObjectId

export const env = {
  RATE_LIMITER: {
    idFromName: idOf,
    idFromString: idOf,
    get: (id) => {
      const state = states.get(id.toString()) ?? emptyRateState()
      states.set(id.toString(), state)
      return {
        consume: async (requests) =>
          consumeWindows(state, requests, Date.now()),
        lastRejectedAt: async () => state.rejectedAt,
      }
    },
  },
} as Partial<WorkerBindings> as WorkerBindings
