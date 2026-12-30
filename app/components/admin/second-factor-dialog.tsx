'use client'

import { useId, useRef } from 'react'
import { SECOND_FACTOR_MESSAGES } from '@/app/(admin)/auth/second-factor/messages'
import SecondFactorForm from '@/app/(admin)/auth/second-factor/second-factor-form'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import { useDialogFocus } from '@/lib/hooks/use-dialog-focus'

/** 위험한 작업을 서버가 실행하기 전에 띄우는 확인 창. 안에 폼이 있으므로 다른 폼 안에 렌더링하지 않는다. */
export default function SecondFactorDialog({
  purpose,
  onVerified,
  onClose,
}: {
  purpose: string
  onVerified: () => void
  onClose: () => void
}) {
  const { locale } = useAdminI18n()
  const t = SECOND_FACTOR_MESSAGES[locale]
  const titleId = useId()
  const introId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const passkeyRef = useRef<HTMLButtonElement>(null)
  useDialogFocus({
    isOpen: true,
    panelRef,
    onClose,
    initialFocusRef: passkeyRef,
  })

  return (
    <div
      className={
        'fixed inset-0 z-40 flex items-center justify-center overflow-y-auto bg-black/40 p-4'
      }
    >
      <div
        ref={panelRef}
        role={'dialog'}
        aria-modal={'true'}
        aria-labelledby={titleId}
        aria-describedby={introId}
        className={
          'bg-surface shadow-elevated flex w-full max-w-md flex-col gap-4 rounded-xl p-6'
        }
      >
        <div className={'flex flex-col gap-1'}>
          <h2 id={titleId} className={'type-heading-3 text-ink'}>
            {t.stepUpTitle}
          </h2>
          <p id={introId} className={'type-body-sm text-ink-muted'}>
            {t.stepUpIntro}
          </p>
        </div>
        <SecondFactorForm
          locale={locale}
          purpose={purpose}
          onVerified={onVerified}
          passkeyRef={passkeyRef}
        />
        <button
          type={'button'}
          className={'admin-btn-secondary w-full'}
          onClick={onClose}
        >
          {t.cancel}
        </button>
      </div>
    </div>
  )
}
