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

/**
 * Traefik은 믿지 않는 상대가 보낸 X-Forwarded-For를 지우고 접속한 주소를 적는다. Cloudflare는 거기에 자기에게 접속한 주소(옛
 * 서버)를 덧붙인다. 그래서 방문자는 언제나 끝에서 두 번째다. 그보다 앞의 값은 방문자가 지어낸 것일 수 있어 보지 않는다.
 */
function forwardedClient(headers: Headers): string | null {
  const address = headers.get(CLIENT_HEADER)?.split(',').at(-2)?.trim()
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
