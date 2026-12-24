// next.config.ts가 가져오므로 server-only와 경로 별칭 import를 쓰지 않는다. 브라우저 번들에도 들어간다.

/**
 * 화면에 그리고 next/image가 최적화해도 되는 외부 이미지의 출처. 호스트만이 아니라 실제로 쓰는 경로까지 적는다.
 * - R2 공개 도메인: 업로드 객체 키는 `projects/`, `sessions/`, `users/`로 시작한다(lib/server/storage/object-key.ts).
 *   `dev.` 호스트는 개발 배포가 쓴다.
 * - Google: 로그인 프로필 사진(`/a/…`, `/a-/…`)만. lh3의 다른 경로는 누구나 올린 임의 크기의 이미지를 준다.
 * - GitHub: 아바타(`/u/<id>`). GitHub가 `?v=4` 같은 쿼리를 붙이므로 쿼리는 막지 않는다.
 * 쿼리를 막은 출처는 같은 원본에 쿼리만 바꿔 최적화 캐시를 계속 빗나가게 할 수 없다.
 */
const REMOTE_IMAGE_SOURCES = [
  {
    hostname: 'image.gdgyonsei.moveto.kr',
    pathPrefixes: ['/projects/', '/sessions/', '/users/'],
    allowQuery: false,
  },
  {
    hostname: 'dev.image.gdgyonsei.moveto.kr',
    pathPrefixes: ['/projects/', '/sessions/', '/users/'],
    allowQuery: false,
  },
  {
    hostname: 'lh3.googleusercontent.com',
    pathPrefixes: ['/a/', '/a-/'],
    allowQuery: false,
  },
  {
    hostname: 'avatars.githubusercontent.com',
    pathPrefixes: ['/u/'],
    allowQuery: true,
  },
] as const

/** `images.remotePatterns`에 그대로 넣는 값. */
export const REMOTE_IMAGE_PATTERNS = REMOTE_IMAGE_SOURCES.flatMap(
  ({ hostname, pathPrefixes, allowQuery }) =>
    pathPrefixes.map((prefix) => ({
      protocol: 'https' as const,
      hostname,
      pathname: `${prefix}**`,
      ...(allowQuery ? {} : { search: '' }),
    }))
)

export function joinImageUrl(baseUrl: string, objectKey: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}/${objectKey.replace(/^\/+/, '')}`
}

// NEXT_PUBLIC_ 환경변수는 빌드 시점에 브라우저 번들에 인라인된다.
export function toPublicImageUrl(objectKey: string): string {
  return joinImageUrl(process.env.NEXT_PUBLIC_IMAGE_URL ?? '', objectKey)
}
