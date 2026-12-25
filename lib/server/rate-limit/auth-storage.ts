// Better Auth의 호출 제한을 공유 제한에 센다. 기본값인 메모리는 isolate마다 따로 센다.
import 'server-only'

import type { BetterAuthRateLimitStorage } from 'better-auth'
import { consumeOrFallBack } from '@/lib/server/rate-limit'

/**
 * 키는 `주소|경로`다. 경로는 부르는 쪽이 마음대로 지을 수 있어, 경로마다 객체를 만들지 않고 주소의 객체 안에
 * 창으로 둔다. 창은 고정 창이다. Better Auth의 메모리 저장소와 달리 허용된 호출이 창을 뒤로 미루지 않는다.
 */
export const authRateLimitStorage: BetterAuthRateLimitStorage = {
  async consume(key, { window, max }) {
    const [address = '', ...path] = key.split('|')
    const { allowed, retryAfterMs } = await consumeOrFallBack('auth', address, [
      { name: path.join('|'), limit: max, windowMs: window * 1000, cost: 1 },
    ])
    return {
      allowed,
      retryAfter: allowed ? null : Math.ceil(retryAfterMs / 1000),
    }
  },
}
