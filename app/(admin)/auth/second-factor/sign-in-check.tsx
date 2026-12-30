'use client'

import SecondFactorForm from '@/app/(admin)/auth/second-factor/second-factor-form'
import { SIGN_IN } from '@/lib/server/second-factor/purpose'
import type { Locale } from '@/lib/i18n'

/** 확인되면 원래 가려던 곳으로 간다. API 주소일 수도 있고 권한도 다시 읽어야 하므로 전체 이동한다. */
export default function SignInCheck({
  locale,
  returnTo,
}: {
  locale: Locale
  returnTo: string
}) {
  return (
    <SecondFactorForm
      locale={locale}
      purpose={SIGN_IN}
      onVerified={() => window.location.replace(returnTo)}
    />
  )
}
