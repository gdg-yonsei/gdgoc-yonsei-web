import 'server-only'

import { getIP } from 'better-auth/api'

/**
 * 운영은 같은 서버의 Traefik(Dokploy) 뒤에 있고, 프록시는 내부망 주소로 이어진다. `X-Forwarded-For`를 오른쪽부터 읽어
 * 내부망 주소를 건너뛰고 처음 나오는 공인 주소를 방문자로 본다. 그 앞의 값은 방문자가 써 보낼 수 있어 믿지 않는다.
 * CDN처럼 공인 주소를 쓰는 프록시를 앞에 두면 그 대역도 여기에 더한다. 빠뜨리면 방문자들이 프록시 주소 하나로 묶인다.
 */
export const ipAddressOptions = {
  trustedProxies: [
    '127.0.0.0/8',
    '10.0.0.0/8',
    '172.16.0.0/12',
    '192.168.0.0/16',
    '::1/128',
    'fc00::/7',
  ],
}

/** 호출 제한에 쓸 방문자 주소. IPv6는 /64 대역으로 묶인다. 알 수 없으면 `null`이다. */
export function getClientAddress(headers: Headers): string | null {
  return getIP(headers, { advanced: { ipAddress: ipAddressOptions } })
}
