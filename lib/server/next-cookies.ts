/**
 * Better Auth의 `nextCookies()`와 같은 일을 한다. `auth.api`를 직접 부르는 Server Action의 응답에도 쿠키를 싣고, 쿠키를
 * 쓸 수 없는 RSC 렌더링에서는 세션을 연장하지 않는다. 원본은 `import('next/headers.js')`의 약속 하나를 모든 요청이
 * 나눠 기다린다. Workers에서는 그것을 시작한 요청이 먼저 끝나면 그 isolate의 로그인·로그아웃 액션이 모두 실패하므로,
 * 여기서는 처음부터 가져와 둔다.
 */
import 'server-only'

import type { BetterAuthPlugin } from 'better-auth'
import {
  createAuthMiddleware,
  setShouldSkipSessionRefresh,
} from 'better-auth/api'
import { parseSetCookieHeader, toCookieOptions } from 'better-auth/cookies'
import { cookies, headers } from 'next/headers'

/** `/api/auth`로 들어온 요청은 응답이 그대로 나가므로 옮길 것이 없다. */
const fromRouter = (ctx: object) => '_flag' in ctx && ctx._flag === 'router'

/** 요청 밖(테스트, 스크립트)에서 부르면 쓸 저장소가 없다. */
const outsideRequest = (error: unknown) =>
  error instanceof Error && /called outside a request scope/.test(error.message)

export function nextCookies() {
  return {
    id: 'next-cookies',
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/get-session',
          handler: createAuthMiddleware(async (ctx) => {
            if (fromRouter(ctx)) return
            const requestHeaders = await headers().catch(() => null)
            if (
              requestHeaders?.get('RSC') === '1' &&
              !requestHeaders.get('next-action')
            ) {
              await setShouldSkipSessionRefresh(true)
            }
          }),
        },
      ],
      after: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            const setCookie = ctx.context.responseHeaders?.get('set-cookie')
            if (fromRouter(ctx) || !setCookie) return
            let store: Awaited<ReturnType<typeof cookies>>
            try {
              store = await cookies()
            } catch (error) {
              if (outsideRequest(error)) return
              throw error
            }
            for (const [name, cookie] of parseSetCookieHeader(setCookie)) {
              if (!name) continue
              try {
                store.set(name, cookie.value, toCookieOptions(cookie))
              } catch {
                // 렌더링 중에는 쿠키를 쓸 수 없다. 원본도 넘긴다.
              }
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin
}
