// 고정 창 호출 제한의 규칙. Durable Object와 메모리 대체물이 함께 쓴다.

/** 창 하나에 쓰려는 비용. `name`은 한 상태 안에서 창을 구별한다. */
export type RateWindow = {
  name: string
  limit: number
  windowMs: number
  cost: number
}

export type RateDecision = { allowed: boolean; retryAfterMs: number }

export type RateState = {
  windows: Map<string, { endsAt: number; count: number }>
  /** 한도를 넘긴 창이 마지막으로 생긴 때. */
  rejectedAt: number | null
}

/** 한 상태에 둘 수 있는 창의 수. 이름에 요청 경로가 들어가는 제한도 있어, 아무 경로나 불러 상태를 키우지 못하게 한다. */
const MAX_WINDOWS = 100

export const emptyRateState = (): RateState => ({
  windows: new Map(),
  rejectedAt: null,
})

/**
 * 비용을 앞에서부터 차감하고, 한도를 넘는 창을 만나면 멈춘다(뒤의 창은 차감하지 않는다). `state`를 고친다.
 * 이미 넘긴 창은 끝날 때까지 바뀌지 않는다. 몰려오는 요청이 저장소 쓰기를 만들지 않도록 `changed`로 알린다.
 */
export function consumeWindows(
  state: RateState,
  requests: readonly RateWindow[],
  now: number
): RateDecision & { changed: boolean } {
  let changed = false
  for (const { name, limit, windowMs, cost } of requests) {
    let window = state.windows.get(name)
    if (!window || now >= window.endsAt) {
      for (const [stored, { endsAt }] of state.windows) {
        if (now >= endsAt) state.windows.delete(stored)
      }
      if (state.windows.size >= MAX_WINDOWS) {
        return { allowed: false, retryAfterMs: windowMs, changed }
      }
      window = { endsAt: now + windowMs, count: 0 }
      state.windows.set(name, window)
    }
    if (window.count <= limit) {
      window.count += cost
      changed = true
      if (window.count > limit) state.rejectedAt = now
    }
    if (window.count > limit) {
      return { allowed: false, retryAfterMs: window.endsAt - now, changed }
    }
  }
  return { allowed: true, retryAfterMs: 0, changed }
}
