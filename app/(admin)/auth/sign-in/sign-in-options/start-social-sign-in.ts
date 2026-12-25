import 'server-only'

import { getIP } from 'better-auth/api'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuth } from '@/auth'
import { createRateLimiter } from '@/lib/server/rate-limit'
import type { SocialProvider } from '@/app/(admin)/auth/sign-in/sign-in-options/social-providers'

// Better Auth의 호출 제한은 /api/auth로 들어온 요청에만 걸린다. Server Action은 auth.api를 직접
// 부르므로 여기서 따로 건다. 호출마다 생기는 verification 행이 빠르게 쌓이는 것만 막으면 되므로,
// 캠퍼스 Wi-Fi처럼 여러 사람이 한 주소를 쓰는 곳에서 함께 로그인해도 걸리지 않게 잡는다.
const perAddress = createRateLimiter('social-sign-in', {
  limit: 20,
  windowMs: 10_000,
})
// 프록시 구성에 따라 주소를 알 수 없으면 모든 방문자가 한 한도를 나눠 쓴다. 좁게 두면 한 사람이
// 모두의 로그인을 막으므로, 이때는 행이 쌓이는 속도만 막는 넉넉한 전체 한도를 쓴다.
const unknownAddress = createRateLimiter('social-sign-in-unknown', {
  limit: 100,
  windowMs: 10_000,
})

/** 소셜 로그인을 시작해 제공자 화면으로 보낸다. 실패하면 오류 코드와 함께 로그인 화면으로 돌아간다. */
export async function startSocialSignIn(
  provider: SocialProvider,
  callbackURL: string
): Promise<never> {
  const [auth, requestHeaders] = await Promise.all([getAuth(), headers()])
  const address = getIP(requestHeaders, auth.options)
  const allowed = await (address
    ? perAddress.consume(address, 1)
    : unknownAddress.consume('all', 1))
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
