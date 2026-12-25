/**
 * 전환하는 동안만 쓴다. 학교 DNS가 바뀔 때까지 옛 서버(Traefik)가 요청을 이 Worker로 넘기는데, 그러면 `CF-Connecting-IP`가
 * 모두 옛 서버의 주소라 방문자 전체가 로그인·수집 한도 하나를 나눠 쓴다. 비밀값을 아는 옛 서버가 넘긴 요청에서만 원래
 * 방문자의 주소로 바꾼다. DNS가 바뀌면 이 파일과 worker/index.ts의 호출, 비밀값 `CUTOVER_PROXY_SECRET`을 지운다.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

const SECRET_HEADER = 'x-cutover-proxy-secret'
const CLIENT_HEADER = 'x-forwarded-for'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** 표기가 달라도 같은 주소면 같은 값. IPv6는 줄여 쓴 방법이 여럿이고, IPv4도 `::ffff:1.2.3.4`로 적을 수 있다. */
function canonical(address: string): string | null {
  const version = isIP(address)
  if (!version) return null
  try {
    return new URL(`http://[${version === 4 ? '::ffff:' : ''}${address}]`)
      .hostname
  } catch {
    return null
  }
}

/**
 * Traefik은 자기에게 접속한 주소를 X-Forwarded-For의 끝에 적는다. 그 앞의 값은 방문자가 지어낸 것일 수 있어 보지 않는다.
 * Cloudflare는 Worker에 넘기기 전에 자기에게 접속한 주소(옛 서버)를 덧붙이지 않는다. 2026-12-25에 시험 배포에서 쟀다. 보낸
 * 값이 그대로 오고, 보내지 않으면 없다. 문서에 없는 동작이라 덧붙인 모양도 받도록, 옛 서버의 주소가 아닌 마지막 값을 쓴다.
 */
function forwardedClient(headers: Headers): string | null {
  const oldServer = canonical(headers.get('cf-connecting-ip') ?? '')
  const address = headers
    .get(CLIENT_HEADER)
    ?.split(',')
    .map((entry) => entry.trim())
    .findLast((entry) => !oldServer || canonical(entry) !== oldServer)
  return address && isIP(address) ? address : null
}

/** 두 헤더는 비밀값과 상관없이 모든 요청에서 지운다. 앱과 로그에 비밀값이나 지어낸 주소가 닿지 않는다. */
export function withForwardedClient(
  request: Request,
  secret: string | undefined
): Request {
  const sent = request.headers.get(SECRET_HEADER)
  if (sent === null && !request.headers.has(CLIENT_HEADER)) return request

  // 길이가 달라도 같은 시간이 걸리도록 해시를 비교한다.
  const trusted =
    Boolean(secret) &&
    sent !== null &&
    timingSafeEqual(digest(sent), digest(secret!))
  const client = trusted ? forwardedClient(request.headers) : null

  const headers = new Headers(request.headers)
  headers.delete(SECRET_HEADER)
  headers.delete(CLIENT_HEADER)
  if (client) headers.set('cf-connecting-ip', client)
  return new Request(request, { headers })
}
