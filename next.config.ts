// Redis 공유 캐시는 REDIS_URL이 있을 때만 쓴다. 보안 헤더는 모든 경로, noindex는 관리자·인증·API에 붙인다.
import type { NextConfig } from 'next'
import { REMOTE_IMAGE_PATTERNS } from './lib/image-url'
import { cacheLifeConfig } from './lib/server/cache/policy'

const hasSharedRedisCache = Boolean(process.env.REDIS_URL)
const exposeTestingApi = process.env.NEXT_EXPOSE_TESTING_API === '1'
// 화면이 이미지를 읽는 곳: 사이트 자신(정적 파일, /_next/image), data:(업로드 미리보기, next/image 자리표시자),
// 그리고 최적화 허용 목록의 호스트(본문 이미지는 R2 주소 그대로, next/image는 .svg 주소를 그대로 내보낸다).
// 그 밖의 호스트로는 요청이 나가지 않으므로, 저장된 이미지 주소로 보는 사람의 IP를 기록하지 못한다.
const imageSources = [
  "'self'",
  'data:',
  ...new Set(
    REMOTE_IMAGE_PATTERNS.map(({ hostname }) => `https://${hostname}`)
  ),
].join(' ')

const securityHeaders = [
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=31536000; includeSubDomains',
  },
  {
    // 스크립트 출처는 제한하지 않는다(Next 인라인 스크립트·인라인 CSS에 nonce가 필요하다).
    // 주입된 마크업이 쓸 수 있는 통로만 막는다: <base> 바꿔치기, 플러그인 객체, 프레임 삽입, 외부 이미지 요청.
    key: 'Content-Security-Policy',
    value: `base-uri 'self'; object-src 'none'; frame-ancestors 'none'; img-src ${imageSources}`,
  },
]

const noIndexHeaders = [
  {
    key: 'X-Robots-Tag',
    value: 'noindex, nofollow, noarchive, nosnippet, noimageindex',
  },
]

const nextConfig: NextConfig = {
  allowedDevOrigins: ['127.0.0.1'],
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  cacheHandler: hasSharedRedisCache
    ? require.resolve('./lib/server/cache/handlers/incremental-redis-cache-handler.cjs')
    : undefined,
  cacheHandlers: {
    default:
      require.resolve('next/dist/server/lib/cache-handlers/default.external'),
    remote:
      require.resolve('./lib/server/cache/handlers/remote-cache-handler.cjs'),
  },
  cacheLife: cacheLifeConfig,
  ...(hasSharedRedisCache ? { cacheMaxMemorySize: 0 } : {}),
  poweredByHeader: false,
  // 메타데이터를 늘 <head>에 넣어 보낸다. 나눠 보내면 목록에 없는 수집기(카카오톡, 네이버)가 제목과 미리보기를 읽지 못한다.
  htmlLimitedBots: /.*/,
  // Satori의 Emscripten 로더는 자기 디렉터리의 hb.wasm을 읽어야 한다. 번들 경로가 깨져 500이 나므로 외부 require한다.
  serverExternalPackages: ['satori'],
  experimental: {
    authInterrupts: true,
    // Cache Components로 방문에서 배운 라우트 조각을 재사용해 재방문 화면을 즉시 그린다.
    cachedNavigations: true,
    dynamicOnHover: true,
    exposeTestingApiInProductionBuild: exposeTestingApi,
    // 공개·관리자 루트가 둘이라 없는 URL의 404는 global-not-found가 레이아웃 없이 그린다.
    globalNotFound: true,
    // 이미지 최적화가 디코딩할 원본의 최대 픽셀 수(기본값 약 2억 6800만). 승인된 사용자가 올린 거대한
    // 이미지 한 장으로 디코딩 메모리를 고갈시키지 못하게 한다. 6400만은 6100만 화소 카메라 원본까지 받는다.
    imgOptMaxInputPixels: 64_000_000,
    // 작은 Tailwind CSS를 HTML에 넣어 첫 방문의 렌더 차단 스타일시트 요청을 없앤다.
    inlineCss: true,
    // proxy가 도는 요청은 Next가 본문을 이 크기까지 메모리에 담은 뒤 페이지·액션에 넘긴다(기본 10MB).
    // proxy를 지나며 본문이 있는 정상 요청은 서버 액션뿐이고 그 상한은 1MB다. 그보다 조금 크게 두어
    // 상한을 넘는 액션이 잘린 본문이 아니라 Next의 413을 받게 한다. API 핸들러는 proxy matcher에서 빠져 있다.
    proxyClientMaxBodySize: '2mb',
    optimizePackageImports: [
      '@heroicons/react',
      'animejs',
      'jotai',
      'motion',
      'react-qr-code',
    ],
    // Action이 동적 캐시를 무효화한다. static 수명은 프리페치한 공개 페이지의 재사용 기간을 정한다.
    staleTimes: {
      dynamic: 30,
      static: 600,
    },
    // 컴포넌트 단위 청크로 내비게이션 때 공용 코드를 재사용하면서도, 첫 로드는 적은 요청으로 합친다.
    turbopackChunking: {
      generateComponentChunks: true,
    },
    turbopackFileSystemCacheForBuild: true,
    turbopackRustReactCompiler: true,
    // 연결 단절 시 요청을 대기시키고 연결이 돌아오면 다시 시도한다.
    useOffline: true,
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    // 업로드 UUID로 이미지 URL이 바뀌므로 최적화 이미지는 한 달 캐시해도 된다.
    // 한 달 동안 캐시해도 안전하다.
    minimumCacheTTL: 60 * 60 * 24 * 31,
    // 호스트 전체가 아니라 실제로 쓰는 경로만 최적화한다. 목록과 이유는 lib/image-url.ts에 있다.
    remotePatterns: REMOTE_IMAGE_PATTERNS,
  },
  // Next 설정의 headers()는 Promise를 돌려줘야 한다.
  // eslint-disable-next-line @typescript-eslint/require-await
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        source: '/admin/:path*',
        headers: noIndexHeaders,
      },
      {
        // 지역화 관리자 URL은 proxy rewrite로 크롤링 가능하며 robots가 막지 않아 같은 noindex 헤더가 필요하다.
        source: '/:lang(en|ko)/admin/:path*',
        headers: noIndexHeaders,
      },
      {
        source: '/auth/:path*',
        headers: noIndexHeaders,
      },
      {
        source: '/api/:path*',
        headers: noIndexHeaders,
      },
    ]
  },
}

export default nextConfig
