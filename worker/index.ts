/**
 * Worker 진입점. 요청은 vinext에 그대로 넘기고, 하루 한 번 Cron Trigger가 부르는 정리를 더한다.
 * 다시 내보내는 이름은 Response Store의 Durable Object와 진입점이라 지우면 배포가 깨진다.
 */
import handler from 'vinext/server/fetch-handler'
import { CANONICAL_HOST } from '@/lib/deployment-targets'

export * from 'vinext/server/fetch-handler'
export { RateLimiter } from '@/lib/server/rate-limit/durable-object'

// vinext의 타입은 빌드할 때만 있는 가상 모듈을 가리킨다.
const vinext = handler as {
  fetch(request: Request, env: unknown, ctx: unknown): Promise<Response>
}

/**
 * 대표 주소가 아닌 호스트(시험 배포, 학교 도메인의 CNAME 대상)로 온 응답은 검색에 넣지 않는다. 페이지 캐시는 호스트를
 * 가리지 않고 함께 쓰므로, 화면을 그릴 때가 아니라 내보내기 직전에 붙인다. 관리자 화면처럼 이미 붙은 것은 그대로 두고,
 * 인증서 발급을 확인하는 `/.well-known/` 아래는 건드리지 않는다.
 */
function withoutIndexing(request: Request, response: Response) {
  const { hostname, pathname } = new URL(request.url)
  if (
    hostname === CANONICAL_HOST ||
    pathname.startsWith('/.well-known/') ||
    response.headers.has('X-Robots-Tag')
  ) {
    return response
  }
  const copy = new Response(response.body, response)
  copy.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return copy
}

const worker = {
  ...vinext,
  async fetch(request: Request, env: unknown, ctx: unknown) {
    return withoutIndexing(request, await vinext.fetch(request, env, ctx))
  },
  // 요청마다 필요하지 않은 코드라 부를 때 가져온다. 돌려준 Promise가 끝날 때까지 Worker가 살아 있다.
  async scheduled(controller: { scheduledTime: number }) {
    const { runDailyMaintenance } = await import('@/lib/server/maintenance')
    await runDailyMaintenance(new Date(controller.scheduledTime))
  },
}

export default worker
