/**
 * 여러 isolate가 함께 쓰는 호출 제한. 제한 이름과 주소(또는 사용자)마다 객체가 하나씩 생긴다.
 * worker/index.ts가 이 클래스를 내보내고, cloudflare.config.ts가 `RATE_LIMITER`로 묶는다.
 */
import { DurableObject } from 'cloudflare:workers'
import {
  consumeWindows,
  emptyRateState,
  type RateDecision,
  type RateState,
  type RateWindow,
} from './windows'

const STATE = 'state'
/** 한도를 넘겼다는 사실을 관리자 화면에 알리는 기간. */
const REJECTION_KEPT_MS = 24 * 60 * 60 * 1000

function expiresAt({ windows, rejectedAt }: RateState): number {
  return Math.max(
    rejectedAt === null ? 0 : rejectedAt + REJECTION_KEPT_MS,
    ...[...windows.values()].map(({ endsAt }) => endsAt)
  )
}

export class RateLimiter extends DurableObject {
  private read(): RateState {
    return this.ctx.storage.kv.get<RateState>(STATE) ?? emptyRateState()
  }

  async consume(requests: RateWindow[]): Promise<RateDecision> {
    const now = Date.now()
    // 읽고 정하고 쓰는 사이에 await가 없어, 함께 온 요청이 같은 개수를 보지 않는다.
    const state = this.read()
    const { changed, ...decision } = consumeWindows(state, requests, now)
    if (!changed) return decision
    this.ctx.storage.kv.put(STATE, state)
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(expiresAt(state))
    }
    return decision
  }

  /** 최근 24시간 안에 한도를 넘긴 때. 없으면 `null`이다. */
  lastRejectedAt(): number | null {
    return this.read().rejectedAt
  }

  /** 창이 모두 끝나면 저장한 것을 지운다. 다녀간 주소마다 객체가 남지 않는다. */
  async alarm() {
    const end = expiresAt(this.read())
    if (Date.now() < end) await this.ctx.storage.setAlarm(end)
    else await this.ctx.storage.deleteAll()
  }
}
