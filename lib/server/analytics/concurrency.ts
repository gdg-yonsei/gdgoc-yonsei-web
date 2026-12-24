/** 동시에 도는 DB 작업 수를 제한한다. 풀의 연결을 한 기능이 다 차지하지 못하게 한다. 운영이 단일 인스턴스라 메모리로 충분하다. */
import 'server-only'

export type ConcurrencyLimiter = {
  /** 자리가 나면 반납 함수를 돌려준다. 기다리는 줄까지 차 있으면 기다리지 않고 `null`이다. */
  acquire(): Promise<(() => void) | null>
}

export function createConcurrencyLimiter(options: {
  limit: number
  maxWaiting: number
}): ConcurrencyLimiter {
  const { limit, maxWaiting } = options
  let running = 0
  const waiting: Array<() => void> = []

  // 기다리는 작업이 있으면 자리를 그대로 넘긴다.
  function releaseOnce() {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }

  return {
    async acquire() {
      if (running < limit) {
        running += 1
        return releaseOnce()
      }
      if (waiting.length >= maxWaiting) return null
      await new Promise<void>((resolve) => waiting.push(resolve))
      return releaseOnce()
    },
  }
}
