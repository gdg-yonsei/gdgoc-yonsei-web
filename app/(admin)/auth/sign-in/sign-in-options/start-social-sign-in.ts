import 'server-only'

import { getIP } from 'better-auth/api'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { createMemoryRateLimiter } from '@/lib/server/analytics/collect/rate-limit'
import type { SocialProvider } from '@/app/(admin)/auth/sign-in/sign-in-options/social-providers'

// Better Auth의 호출 제한은 /api/auth로 들어온 요청에만 걸린다. Server Action은 auth.api를 직접
// 부르므로 /sign-in/social과 같은 한도(주소당 10초에 3번)를 여기서 건다. 호출마다 verification 행이 생긴다.
const limiter = createMemoryRateLimiter({ limit: 3, windowMs: 10_000 })

/** 소셜 로그인을 시작해 제공자 화면으로 보낸다. 실패하면 오류 코드와 함께 로그인 화면으로 돌아간다. */
export async function startSocialSignIn(
  provider: SocialProvider,
  callbackURL: string
): Promise<never> {
  const requestHeaders = await headers()
  // 주소를 알 수 없으면 Better Auth처럼 한 한도를 함께 쓴다.
  const address = getIP(requestHeaders, auth.options) ?? 'unknown'
  if (!limiter.consume(address, 1)) {
    redirect('/auth/sign-in?error=too_many_requests')
  }

  const result = await auth.api.signInSocial({
    body: {
      provider,
      callbackURL,
      errorCallbackURL: '/auth/sign-in',
    },
    headers: requestHeaders,
  })

  if (!result.url) {
    redirect(`/auth/sign-in?error=${provider}_start_failed`)
  }
  redirect(result.url)
}
