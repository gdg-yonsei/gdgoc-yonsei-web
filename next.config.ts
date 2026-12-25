// vinext가 읽는 Next 설정. 보안 헤더는 모든 경로, noindex는 관리자·인증·API에 붙인다. 캐시 저장소와 React Compiler는
// vite.config.ts에 있다.
import type { NextConfig } from 'next'
import { REMOTE_IMAGE_PATTERNS } from './lib/image-url'
import { cacheLifeConfig } from './lib/server/cache/policy'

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
  cacheLife: cacheLifeConfig,
  poweredByHeader: false,
  // 메타데이터를 늘 <head>에 넣어 보낸다. 나눠 보내면 목록에 없는 수집기(카카오톡, 네이버)가 제목과 미리보기를 읽지 못한다.
  htmlLimitedBots: /.*/,
  experimental: {
    authInterrupts: true,
    dynamicOnHover: true,
    // 공개·관리자 루트가 둘이라 없는 URL의 404는 global-not-found가 레이아웃 없이 그린다.
    globalNotFound: true,
    // 작은 Tailwind CSS를 HTML에 넣어 첫 방문의 렌더 차단 스타일시트 요청을 없앤다.
    inlineCss: true,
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
