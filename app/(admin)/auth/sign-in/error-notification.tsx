'use client'

import { useSearchParams } from 'next/navigation'
import { SOCIAL_PROVIDERS } from '@/app/(admin)/auth/sign-in/sign-in-options/social-providers'

const EXPIRED = 'The sign-in request expired. Please try again.'

// 알려진 오류 코드만 고정 문구로 바꾼다. `error` 값은 링크를 만든 사람이 정할 수 있으므로
// 그대로 보이면 실제 로그인 화면에 임의의 안내문을 띄울 수 있다.
const MESSAGES: Record<string, string> = {
  github_start_failed: SOCIAL_PROVIDERS.github.startError,
  google_start_failed: SOCIAL_PROVIDERS.google.startError,
  too_many_requests:
    'Too many sign-in attempts. Please wait a moment and try again.',
  access_denied: 'Sign-in was cancelled.',
  state_mismatch: EXPIRED,
  state_not_found: EXPIRED,
  please_restart_the_process: EXPIRED,
  invalid_callback_request: EXPIRED,
  account_not_linked:
    'This email is already registered with a different sign-in method.',
}

const FALLBACK = 'Sign-in failed. Please try again.'

/** `error` 쿼리 값이 있으면 그 코드에 해당하는 고정 문구를 보여 준다. */
export default function ErrorNotification() {
  const searchParams = useSearchParams()

  const code = searchParams.get('error')
  return (
    <p role={'alert'} className={'type-body-sm text-danger'}>
      {code === null ? null : (MESSAGES[code] ?? FALLBACK)}
    </p>
  )
}
