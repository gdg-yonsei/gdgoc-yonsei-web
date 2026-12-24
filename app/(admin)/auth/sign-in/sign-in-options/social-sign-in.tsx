import SocialSubmitButton from '@/app/(admin)/auth/sign-in/sign-in-options/social-submit-button'
import { startSocialSignIn } from '@/app/(admin)/auth/sign-in/sign-in-options/start-social-sign-in'
import type { SocialProvider } from '@/app/(admin)/auth/sign-in/sign-in-options/social-providers'

/** `callbackURL`은 관리자 홈 또는 로그인 뒤 이어 갈 MCP OAuth 요청이다. */
export default function SocialSignIn({
  provider,
  callbackURL,
}: {
  provider: SocialProvider
  callbackURL: string
}) {
  return (
    <form
      action={async () => {
        'use server'
        await startSocialSignIn(provider, callbackURL)
      }}
      className={'w-full'}
    >
      <SocialSubmitButton provider={provider} />
    </form>
  )
}
