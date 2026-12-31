/**
 * Worker 진입점. 요청은 vinext에 그대로 넘기고, 하루 한 번 Cron Trigger가 부르는 정리를 더한다.
 * 다시 내보내는 이름은 Response Store의 Durable Object와 진입점이라 지우면 배포가 깨진다.
 */
import handler from 'vinext/server/fetch-handler'
import { ALIAS_HOST, CANONICAL_HOST } from '@/lib/deployment-targets'
import { withForwardedClient } from './cutover-proxy'

export * from 'vinext/server/fetch-handler'
export { RateLimiter } from '@/lib/server/rate-limit/durable-object'

// vinext의 타입은 빌드할 때만 있는 가상 모듈을 가리킨다.
const vinext = handler as {
  fetch(request: Request, env: unknown, ctx: unknown): Promise<Response>
}

type WorkerEnv = {
  ASSETS?: { fetch(request: Request): Promise<Response> }
  ALIAS_REDIRECT?: string
  /** 전환하는 동안에만 넣는다. 선언하지 않아 없어도 배포된다. */
  CUTOVER_PROXY_SECRET?: string
}

type WorkerContext = { waitUntil(work: Promise<unknown>): void }

const BUILD_FILES = '/_next/static/'
/** 이미지를 줄이는 주소. 뒤의 것은 vinext가 따로 여는 같은 기능이다. */
const RESIZED_IMAGE = /^\/_(?:next|vinext)\/image\/?$/

/** vinext처럼 `%61` 같은 표기를 풀어 읽는다. 그대로 비교하면 다르게 적은 주소가 vinext의 이미지 기능에 닿는다. */
function isResizedImage(pathname: string) {
  try {
    return RESIZED_IMAGE.test(decodeURI(pathname))
  } catch {
    return false
  }
}

/** 인증서 발급을 확인하는 경로. 어느 호스트에서도 옮기거나 고치지 않는다. */
const isWellKnown = (url: URL) => url.pathname.startsWith('/.well-known/')

/** CNAME 대상 호스트로 온 방문을 대표 주소의 같은 경로로 보낸다. 다른 메서드는 본문을 잃을 수 있어 옮기지 않는다. */
function aliasRedirect(request: Request, env: WorkerEnv): Response | null {
  const url = new URL(request.url)
  if (
    env.ALIAS_REDIRECT !== 'on' ||
    url.hostname !== ALIAS_HOST ||
    !['GET', 'HEAD'].includes(request.method) ||
    isWellKnown(url)
  ) {
    return null
  }
  url.hostname = CANONICAL_HOST
  // 기한이 없으면 브라우저가 301을 계속 기억해, 끈 뒤에도 이미 온 방문자를 되돌릴 수 없다.
  return new Response(null, {
    status: 301,
    headers: { Location: url.href, 'Cache-Control': 'max-age=3600' },
  })
}

/**
 * 대표 주소가 아닌 호스트(시험 배포, 학교 도메인의 CNAME 대상)로 온 응답은 검색에 넣지 않는다. 페이지 캐시는 호스트를
 * 가리지 않고 함께 쓰므로, 화면을 그릴 때가 아니라 내보내기 직전에 붙인다. 관리자 화면처럼 이미 붙은 것은 그대로 둔다.
 */
function withoutIndexing(request: Request, response: Response) {
  const url = new URL(request.url)
  if (
    url.hostname === CANONICAL_HOST ||
    isWellKnown(url) ||
    response.headers.has('X-Robots-Tag')
  ) {
    return response
  }
  const copy = new Response(response.body, response)
  copy.headers.set('X-Robots-Tag', 'noindex, nofollow')
  return copy
}

/**
 * 이름에 해시가 든 빌드 파일. public/_headers의 규칙은 없는 파일의 404에도 붙어, 배포가 퍼지는 동안 잠깐 없던 파일을
 * 브라우저가 1년 동안 없는 것으로 기억하게 된다. 상태에 따라 붙이는 규칙이 없으므로 여기서 고친다.
 */
async function buildFile(
  request: Request,
  assets: NonNullable<WorkerEnv['ASSETS']>
) {
  const response = await assets.fetch(request)
  if (response.status !== 404) return response
  const missing = new Response(response.body, response)
  missing.headers.set('Cache-Control', 'no-store')
  return missing
}

/** 저장하는 요청인지. 로그인 콜백은 GET이지만 사용자와 계정을 차례로 저장한다. */
const isWrite = (request: Request) =>
  !['GET', 'HEAD'].includes(request.method) ||
  new URL(request.url).pathname.startsWith('/api/auth/')

const worker = {
  ...vinext,
  async fetch(received: Request, env: WorkerEnv, ctx: WorkerContext) {
    const { pathname } = new URL(received.url)
    if (env.ASSETS && pathname.startsWith(BUILD_FILES)) {
      return withoutIndexing(received, await buildFile(received, env.ASSETS))
    }
    if (isResizedImage(pathname)) {
      const { resizedImage } = await import('@/lib/server/images/resized-image')
      return withoutIndexing(received, await resizedImage(received))
    }
    const request = withForwardedClient(received, env.CUTOVER_PROXY_SECRET)
    const redirect = aliasRedirect(request, env)
    if (redirect) return redirect
    const response = vinext.fetch(request, env, ctx)
    // 방문자가 연결을 끊으면 Workers는 요청을 그 자리에서 버린다. 저장한 뒤의 정리(이미지 삭제 등)가 빠지지 않게
    // 끝까지 돌린다(30초까지). 오류는 아래의 await가 던진다.
    if (isWrite(request)) ctx.waitUntil(response.catch(() => {}))
    return withoutIndexing(request, await response)
  },
  // 요청마다 필요하지 않은 코드라 부를 때 가져온다. 돌려준 Promise가 끝날 때까지 Worker가 살아 있다.
  async scheduled(controller: { scheduledTime: number }) {
    const { runDailyMaintenance } = await import('@/lib/server/maintenance')
    await runDailyMaintenance(new Date(controller.scheduledTime))
  },
}

export default worker
