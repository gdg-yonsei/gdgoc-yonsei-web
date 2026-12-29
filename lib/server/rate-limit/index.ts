/** 모든 isolate가 함께 세는 호출 제한. Worker의 메모리는 isolate마다 따로라 거기서 세면 한도가 몇 배로 늘어난다. */
import 'server-only'

import { env } from 'cloudflare:workers'
import { logger } from '@/lib/server/logger'
import { createMemoryRateLimits } from './memory'
import type { RateDecision, RateWindow } from './windows'

function limiterFor(scope: string, key: string) {
  const namespace = env.RATE_LIMITER
  // 이름에는 방문자 주소가 들어간다. 이름 대신 거기서 나온 ID만 넘겨, 객체 쪽에 주소가 남지 않게 한다.
  const id = namespace.idFromName(`${scope}:${key}`).toString()
  return namespace.get(namespace.idFromString(id))
}

/** 제한 객체가 답하지 않을 때 기다리는 시간. 평소에는 수십 ms 안에 답한다. */
const ANSWER_WITHIN_MS = 2_000

/** 답이 늦으면 실패로 본다. 객체가 멈추면 로그인과 등록이 오류도 없이 함께 멈추기 때문이다. */
async function answered<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The shared limiter did not answer in time.')),
      ANSWER_WITHIN_MS
    )
  })
  try {
    return await Promise.race([call, late])
  } finally {
    clearTimeout(timer)
  }
}

/** 공유 제한만 쓴다. 부를 수 없거나 답이 늦으면 예외를 던지므로 부르는 쪽이 어떻게 할지 정한다. */
export async function consumeShared(
  scope: string,
  key: string,
  requests: RateWindow[]
): Promise<RateDecision> {
  const { allowed, retryAfterMs } = await answered(
    limiterFor(scope, key).consume(requests)
  )
  return { allowed, retryAfterMs }
}

export async function lastRejectedAt(
  scope: string,
  key: string
): Promise<number | null> {
  return answered(limiterFor(scope, key).lastRejectedAt())
}

const fallback = createMemoryRateLimits()

/**
 * 공유 제한이 실패하면 같은 한도를 이 isolate의 메모리에서 센다. 로그인과 등록이 함께 멈추지 않으면서
 * 한도 없이 열리지도 않는다. 그동안 한도는 isolate 수만큼 느슨해진다.
 */
export async function consumeOrFallBack(
  scope: string,
  key: string,
  requests: RateWindow[]
): Promise<RateDecision> {
  try {
    return await consumeShared(scope, key, requests)
  } catch (error) {
    logger.error('rate-limit', error, { scope })
    return fallback.consume(`${scope}:${key}`, requests)
  }
}

export type RateLimiter = {
  /** 비용을 차감하고 한도 안이면 true를 돌려준다. */
  consume(key: string, cost: number): Promise<boolean>
}

/** `name`은 제한마다 달라야 한다. 같으면 한도를 나눠 쓴다. */
export function createRateLimiter(
  name: string,
  options: { limit: number; windowMs: number }
): RateLimiter {
  return {
    async consume(key, cost) {
      const { allowed } = await consumeOrFallBack(name, key, [
        { name: 'all', cost, ...options },
      ])
      return allowed
    },
  }
}
