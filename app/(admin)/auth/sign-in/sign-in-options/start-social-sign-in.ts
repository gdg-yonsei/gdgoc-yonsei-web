import 'server-only'

import { getIP } from 'better-auth/api'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { createMemoryRateLimiter } from '@/lib/server/analytics/collect/rate-limit'
import type { SocialProvider } from '@/app/(admin)/auth/sign-in/sign-in-options/social-providers'

// Better Auth의 호출 제한은 /api/auth로 들어온 요청에만 걸린다. Server Action은 auth.api를 직접
// 부르므로 /sign-in/social과 같은 한도(주소당 10초에 3번)를 여기서 건다. 호출마다 verification 행이 생긴다.
const perAddress = createMemoryRateLimiter({ limit: 3, windowMs: 10_000 })
// 프록시 구성에 따라 주소를 알 수 없으면 모든 방문자가 한 한도를 나눠 쓴다. 3번으로 두면 한 사람이
// 모두의 로그인을 막으므로, 이때는 행이 쌓이는 속도만 막는 넉넉한 전체 한도를 쓴다.
const unknownAddress = createMemoryRateLimiter({ limit: 30, windowMs: 10_000 })

/** 소셜 로그인을 시작해 제공자 화면으로 보낸다. 실패하면 오류 코드와 함께 로그인 화면으로 돌아간다. */
export async function startSocialSignIn(
  provider: SocialProvider,
  callbackURL: string
): Promise<never> {
  const requestHeaders = await headers()
  const address = getIP(requestHeaders, auth.options)
  const allowed = address
    ? perAddress.consume(address, 1)
    : unknownAddress.consume('all', 1)
  if (!allowed) {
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
