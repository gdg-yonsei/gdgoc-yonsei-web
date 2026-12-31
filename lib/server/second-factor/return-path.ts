// 2차 인증을 마친 뒤 돌아갈 주소. 쿼리로 받으므로 이 사이트의 정해진 화면만 허용한다.
const SECOND_FACTOR_PATH = '/auth/second-factor'
const FALLBACK = '/admin'
const RETURN_TO = [
  /^\/(?:ko\/|en\/)?admin(?:$|[/?])/,
  /^\/auth\/(?:mcp-consent|email-change|image-upload)\?/,
  /^\/api\/auth\/oauth2\/authorize\?/,
]

export function secondFactorPath(next: string): string {
  return `${SECOND_FACTOR_PATH}?${new URLSearchParams({ next })}`
}

/** 허용한 화면이 아니면 관리자 홈이다. `//host`, `/\host`, `/admin/../..`처럼 다른 곳으로 풀리는 값도 받지 않는다. */
export function secondFactorReturnPath(next: unknown): string {
  if (typeof next !== 'string') return FALLBACK
  let url: URL
  try {
    url = new URL(next, 'https://self.invalid')
  } catch {
    return FALLBACK
  }
  const path = `${url.pathname}${url.search}`
  return url.origin === 'https://self.invalid' &&
    next.startsWith(path) &&
    RETURN_TO.some((allowed) => allowed.test(path))
    ? path
    : FALLBACK
}
