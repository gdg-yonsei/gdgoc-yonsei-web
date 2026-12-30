'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import SecondFactorDialog from '@/app/components/admin/second-factor-dialog'
import { authClient } from '@/lib/auth-client'
import { purposes } from '@/lib/server/second-factor/purpose'

/**
 * 이미 등록된 인증기는 ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED에 맞는 별도 문구로 안내한다. 최고관리자는 지금 쓰는
 * 수단으로 확인한 뒤에만 더할 수 있다(auth-hooks.ts).
 */
export default function RegisterPasskeyButton({
  isSuperAdmin = false,
}: {
  isSuperAdmin?: boolean
}) {
  const { t } = useAdminI18n()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [isConfirming, setIsConfirming] = useState(false)

  function registerPasskey() {
    startTransition(async () => {
      try {
        const result = await authClient.passkey.addPasskey()

        if (!result.error) {
          alert(t('registerPasskeySuccess'))
          router.refresh()
          return
        }

        alert(
          t(
            'code' in result.error &&
              result.error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'
              ? 'registerPasskeyAlreadyRegistered'
              : 'registerPasskeyError'
          )
        )
      } catch {
        alert(t('registerPasskeyError'))
      }
    })
  }

  return (
    <>
      <button
        type={'button'}
        className={'admin-btn-secondary self-start'}
        onClick={() =>
          isSuperAdmin ? setIsConfirming(true) : registerPasskey()
        }
        disabled={isPending}
        aria-busy={isPending}
      >
        {t('registerPasskey')}
      </button>
      {isConfirming && (
        <SecondFactorDialog
          purpose={purposes.addPasskey()}
          onClose={() => setIsConfirming(false)}
          onVerified={() => {
            setIsConfirming(false)
            registerPasskey()
          }}
        />
      )}
    </>
  )
}
