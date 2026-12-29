import 'server-only'

import { getIP } from 'better-auth/api'

/**
 * 방문자 주소는 Cloudflare가 요청마다 직접 써 넣는 `CF-Connecting-IP`에서만 읽는다. 방문자가 같은 이름으로 보낸 값은
 * Cloudflare가 덮어쓴다. `X-Forwarded-For` 같은 다른 헤더는 방문자가 마음대로 쓸 수 있어 보지 않는다.
 * Worker는 Cloudflare를 거쳐야만 불린다(workers.dev 주소는 꺼져 있다). 다른 서버에서 돌리면 이 전제가 깨진다.
 */
export const ipAddressOptions = {
  ipAddressHeaders: ['cf-connecting-ip'],
}

/** 호출 제한에 쓸 방문자 주소. IPv6는 /64 대역으로 묶인다. 알 수 없으면 `null`이다. */
export function getClientAddress(headers: Headers): string | null {
  return getIP(headers, { advanced: { ipAddress: ipAddressOptions } })
}
