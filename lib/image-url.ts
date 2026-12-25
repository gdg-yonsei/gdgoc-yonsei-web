// next.config.ts가 가져오므로 server-only와 경로 별칭 import를 쓰지 않는다. 브라우저 번들에도 들어간다.

/**
 * 화면에 그리고 Cloudflare가 줄여도 되는 외부 이미지의 출처. 호스트만이 아니라 실제로 쓰는 경로까지 적는다.
 * - R2 공개 도메인: 업로드 객체 키는 `projects/`, `sessions/`, `users/`로 시작한다(lib/server/storage/object-key.ts).
 *   `dev.` 호스트는 개발 배포가 쓴다.
 * - Google: 로그인 프로필 사진(`/a/…`, `/a-/…`)만. lh3의 다른 경로는 누구나 올린 임의 크기의 이미지를 준다.
 * - GitHub: 아바타(`/u/<id>`). GitHub가 붙이는 `?v=4`만 받는다. 저장된 값의 쿼리가 다르거나 없으면
 *   `allowedUserImage`가 맞춘다.
 * 쿼리는 정해진 값 하나만 받는다. 같은 원본에 쿼리만 바꿔 최적화 캐시를 계속 빗나가게 할 수 없다.
 */
const REMOTE_IMAGE_SOURCES = [
  {
    hostname: 'image.gdgyonsei.moveto.kr',
    pathPrefixes: ['/projects/', '/sessions/', '/users/'],
    search: '',
    siteOwned: true,
  },
  {
    hostname: 'dev.image.gdgyonsei.moveto.kr',
    pathPrefixes: ['/projects/', '/sessions/', '/users/'],
    search: '',
    siteOwned: true,
  },
  {
    hostname: 'lh3.googleusercontent.com',
    pathPrefixes: ['/a/', '/a-/'],
    search: '',
    siteOwned: false,
  },
  {
    hostname: 'avatars.githubusercontent.com',
    pathPrefixes: ['/u/'],
    search: '?v=4',
    siteOwned: false,
  },
] as const

/** CSP의 `img-src`에 넣는 호스트. */
export const REMOTE_IMAGE_HOSTS = REMOTE_IMAGE_SOURCES.map(
  ({ hostname }) => hostname
)

// 사이트 내부 경로(`/…`). `//host`와 `/\host`는 브라우저가 다른 호스트로 읽으므로 내부 경로가 아니다.
// 브라우저는 URL의 탭·줄바꿈을 지우고 읽으므로(`/<탭>/host` → `//host`) 공백·제어 문자도 받지 않는다.
// 쿼리가 붙은 내부 경로도 받지 않는다. 같은 원본에 쿼리만 바꿔 변환을 계속 새로 시킬 수 있다.
const SITE_PATH = /^\/(?![/\\])[^?#\\\u0000-\u0020\u007f]*$/

function matchesRemoteSource(src: string, siteOwnedOnly: boolean): boolean {
  let url: URL
  try {
    url = new URL(src)
  } catch {
    return false
  }

  return REMOTE_IMAGE_SOURCES.some(
    (source) =>
      url.protocol === 'https:' &&
      url.hostname === source.hostname &&
      url.port === '' &&
      (!siteOwnedOnly || source.siteOwned) &&
      url.search === source.search &&
      source.pathPrefixes.some((prefix) => url.pathname.startsWith(prefix))
  )
}

/**
 * 사이트가 직접 내보내는 이미지인지: 사이트 내부 경로이거나 업로드 이미지 호스트의 주소.
 * 마크다운 본문의 이미지처럼 글쓴이가 주소를 자유롭게 적는 곳에 쓴다. 다른 호스트의 이미지를 그리면
 * 그 호스트가 방문자와 관리자의 IP·방문 시각을 기록할 수 있다.
 */
export function isSiteImageUrl(src: string): boolean {
  return SITE_PATH.test(src) || matchesRemoteSource(src, true)
}

// GitHub는 쿼리와 무관하게 같은 아바타를 준다(`s`는 크기). 최적화 허용 목록의 쿼리 하나로 맞춘다.
const GITHUB_AVATAR =
  /^(https:\/\/avatars\.githubusercontent\.com\/u\/\d+)(?:\?[^#]*)?$/

/**
 * 화면에 그려도 되는 사용자 프로필 이미지면 그 값을, 아니면 `null`을 돌려준다. `null`이면 부른 곳이
 * 기본 이미지나 머리글자를 쓴다. 허용하는 값은 사이트 내부 경로, 업로드 이미지 호스트, Google·GitHub 아바타다.
 * `users.image`는 우리 서비스의 검사를 거치지 않는 경로로도 저장될 수 있어 그릴 때 다시 확인한다.
 */
export function allowedUserImage(
  src: string | null | undefined
): string | null {
  if (!src) return null
  const image = src.replace(GITHUB_AVATAR, '$1?v=4')
  return SITE_PATH.test(image) || matchesRemoteSource(image, false)
    ? image
    : null
}

/**
 * Cloudflare가 `width`에 맞춰 줄이고 브라우저가 받는 형식(AVIF, WebP)으로 바꾼 이미지의 주소. 원본보다 키우지 않는다.
 * 허용 목록 밖의 주소면 `null`이다. 변환에 실패하면(월 한도 초과 등) 우리 존의 이미지는 원본으로 돌려보낸다. Google과
 * GitHub의 사진은 돌려보내지 않는다. 방문자의 브라우저가 그 호스트에 직접 요청하게 된다.
 */
export function transformedImageUrl(src: string, width: number): string | null {
  const siteOwned = isSiteImageUrl(src)
  if (!siteOwned && !matchesRemoteSource(src, false)) return null

  const options = [
    `width=${width}`,
    'quality=75',
    'format=auto',
    'fit=scale-down',
    'metadata=none',
    ...(siteOwned ? ['onerror=redirect'] : []),
  ]
  return `/cdn-cgi/image/${options.join(',')}/${src.replace(/^\//, '')}`
}

export function joinImageUrl(baseUrl: string, objectKey: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}/${objectKey.replace(/^\/+/, '')}`
}

// NEXT_PUBLIC_ 환경변수는 빌드 시점에 브라우저 번들에 인라인된다.
export function toPublicImageUrl(objectKey: string): string {
  return joinImageUrl(process.env.NEXT_PUBLIC_IMAGE_URL ?? '', objectKey)
}
