'use client'

import {
  startTransition,
  useActionState,
  useId,
  type FormEvent,
  type RefObject,
} from 'react'
import { startAuthentication } from '@simplewebauthn/browser'
import {
  finishPasskeyCheck,
  startPasskeyCheck,
  submitCode,
  type CheckResult,
} from '@/app/(admin)/auth/second-factor/actions'
import { SECOND_FACTOR_MESSAGES } from '@/app/(admin)/auth/second-factor/messages'
import type { Locale } from '@/lib/i18n'

async function checkPasskey(purpose: string): Promise<CheckResult> {
  try {
    const optionsJSON = await startPasskeyCheck(purpose)
    if (typeof optionsJSON === 'string') return optionsJSON
    return await finishPasskeyCheck(
      purpose,
      await startAuthentication({ optionsJSON })
    )
  } catch {
    // 기기 창을 닫거나 시간이 지난 경우도 여기로 온다.
    return 'failed'
  }
}

/** 패스키나 코드로 한 번 확인한다. 확인은 `purpose`에 적힌 동작에만 쓸 수 있다. */
export default function SecondFactorForm({
  locale,
  purpose,
  onVerified,
  passkeyRef,
}: {
  locale: Locale
  purpose: string
  onVerified: () => void
  passkeyRef?: RefObject<HTMLButtonElement | null>
}) {
  const t = SECOND_FACTOR_MESSAGES[locale]
  const codeId = useId()
  const errorId = useId()
  const [result, check, isPending] = useActionState(
    async (_previous: CheckResult | null, run: () => Promise<CheckResult>) => {
      const next = await run().catch(() => 'failed' as const)
      if (next === 'ok') onVerified()
      return next
    },
    null
  )
  const error = result && result !== 'ok' ? t[result] : ''

  function start(run: () => Promise<CheckResult>) {
    startTransition(() => check(run))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = new FormData(event.currentTarget).get('code') as string
    start(() => submitCode(purpose, code))
  }

  return (
    <div className={'flex flex-col gap-4'}>
      <button
        ref={passkeyRef}
        type={'button'}
        className={'admin-btn-primary w-full'}
        disabled={isPending}
        aria-busy={isPending}
        onClick={() => start(() => checkPasskey(purpose))}
      >
        {t.usePasskey}
      </button>
      <form
        onSubmit={handleSubmit}
        className={'border-hairline flex flex-col gap-2 border-t pt-4'}
      >
        <label htmlFor={codeId} className={'admin-field-label'}>
          {t.codeLabel}
        </label>
        <input
          id={codeId}
          name={'code'}
          type={'text'}
          autoComplete={'one-time-code'}
          autoCapitalize={'none'}
          spellCheck={false}
          required={true}
          className={'admin-input'}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
        />
        <button
          type={'submit'}
          className={'admin-btn-secondary w-full'}
          disabled={isPending}
        >
          {t.submitCode}
        </button>
      </form>
      {error && (
        <p id={errorId} role={'alert'} className={'type-body-sm text-danger'}>
          {error}
        </p>
      )}
    </div>
  )
}
