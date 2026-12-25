'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import {
  confirmEmailChangeAction,
  type EmailChangeState,
} from '@/app/(admin)/auth/email-change/actions'
import { EMAIL_CHANGE_MESSAGES } from '@/app/(admin)/auth/email-change/messages'
import type { Locale } from '@/lib/i18n'

/** 화면을 여는 것만으로는 아무것도 바뀌지 않는다. 버튼을 눌러야 서버 액션이 변경을 적용한다. */
export default function ConfirmForm({
  locale,
  token,
  profileHref,
}: {
  locale: Locale
  token: string
  profileHref: string
}) {
  const t = EMAIL_CHANGE_MESSAGES[locale]
  const [state, action, isPending] = useActionState<EmailChangeState>(
    confirmEmailChangeAction.bind(null, token),
    'idle'
  )

  if (state === 'done') {
    return (
      <div className={'flex flex-col gap-4'} lang={locale}>
        <p role={'status'} className={'type-body text-ink'}>
          {t.done}
        </p>
        <Link href={profileHref} className={'admin-btn-primary self-start'}>
          {t.toProfile}
        </Link>
      </div>
    )
  }

  return (
    <form action={action} className={'flex flex-col gap-6'} lang={locale}>
      <div className={'flex flex-col gap-1'}>
        <h1 className={'type-heading-2 text-ink'}>{t.title}</h1>
        <p className={'type-body-sm text-ink-muted'}>{t.intro}</p>
      </div>
      {state === 'failed' && (
        <p role={'alert'} className={'type-body-sm text-danger'}>
          {t.failed}
        </p>
      )}
      <button
        type={'submit'}
        className={'admin-btn-primary self-start'}
        disabled={isPending}
        aria-busy={isPending}
      >
        {t.confirm}
      </button>
    </form>
  )
}
