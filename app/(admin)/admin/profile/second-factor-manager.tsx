'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import QRCode from 'react-qr-code'
import {
  confirmTotpSetupAction,
  disableTotpAction,
  startTotpSetupAction,
} from '@/app/(admin)/admin/profile/second-factor-actions'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import SecondFactorDialog from '@/app/components/admin/second-factor-dialog'
import RegisterPasskeyButton from '@/app/components/auth/register-passkey-button'
import { authClient } from '@/lib/auth-client'
import { purposes } from '@/lib/server/second-factor/purpose'

/** `usable`이 거짓이면 본인 확인을 한 적이 없어 2차 인증 수단으로 세지 않는다. */
type Passkey = {
  id: string
  name: string
  registered: string
  usable: boolean
}

/** 확인을 받은 뒤 이어서 할 일. 최고관리자만 거친다. */
type StepUp = { purpose: string; run: () => void }

export default function SecondFactorManager({
  isSuperAdmin,
  passkeys,
  totpSince,
}: {
  isSuperAdmin: boolean
  passkeys: Passkey[]
  totpSince: string | null
}) {
  const { t } = useAdminI18n()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [stepUp, setStepUp] = useState<StepUp | null>(null)
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(
    null
  )
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [error, setError] = useState('')
  const usable =
    passkeys.filter((passkey) => passkey.usable).length + (totpSince ? 1 : 0)
  const isLast = isSuperAdmin && usable <= 1

  function start(run: () => Promise<void>) {
    setError('')
    startTransition(async () => {
      try {
        await run()
      } catch {
        setError(t('secondFactorFailed'))
      }
    })
  }

  function startSetup() {
    start(async () => {
      const result = await startTotpSetupAction()
      if (result.ok) setSetup(result.data)
      else if (result.purpose) {
        setStepUp({ purpose: result.purpose, run: startSetup })
      } else setError(result.message)
    })
  }

  function finishSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = new FormData(event.currentTarget).get('code') as string
    start(async () => {
      const result = await confirmTotpSetupAction(code)
      if (!result.ok) return setError(result.message)
      setSetup(null)
      setRecoveryCodes(result.data.recoveryCodes)
      router.refresh()
    })
  }

  function disable() {
    start(async () => {
      const result = await disableTotpAction()
      if (result.ok) router.refresh()
      else if (result.purpose) {
        setStepUp({ purpose: result.purpose, run: disable })
      } else setError(result.message)
    })
  }

  function deletePasskey(id: string) {
    const run = () =>
      start(async () => {
        const result = await authClient.passkey.deletePasskey({ id })
        if (result.error) throw new Error(result.error.message)
        router.refresh()
      })
    if (isSuperAdmin) setStepUp({ purpose: purposes.deletePasskey(id), run })
    else run()
  }

  return (
    <div className={'flex flex-col gap-6'}>
      <div className={'flex flex-col gap-2'}>
        <h3 className={'admin-field-label'}>{t('passkeys')}</h3>
        {passkeys.length === 0 && (
          <p className={'type-body-sm text-ink-muted'}>{t('passkeyNone')}</p>
        )}
        <ul className={'flex flex-col gap-2'}>
          {passkeys.map((passkey) => (
            <li
              key={passkey.id}
              className={'flex flex-wrap items-center justify-between gap-2'}
            >
              <span className={'type-body-sm text-ink break-all'}>
                {passkey.name}
                {passkey.registered && ` · ${passkey.registered}`}
              </span>
              <button
                type={'button'}
                className={'admin-btn-danger min-h-9 px-3'}
                disabled={
                  isPending || (isLast && (passkey.usable || usable === 0))
                }
                aria-label={`${t('delete')}: ${passkey.name}`}
                onClick={() => deletePasskey(passkey.id)}
              >
                {t('delete')}
              </button>
            </li>
          ))}
        </ul>
        <RegisterPasskeyButton isSuperAdmin={isSuperAdmin} />
      </div>

      <div className={'border-hairline flex flex-col gap-2 border-t pt-4'}>
        <h3 className={'admin-field-label'}>{t('authenticatorApp')}</h3>
        <p className={'type-body-sm text-ink-muted'}>
          {totpSince
            ? `${t('authenticatorAppOn')} · ${totpSince}`
            : t('authenticatorAppOff')}
        </p>
        {!setup && (
          <div className={'flex flex-wrap gap-2'}>
            <button
              type={'button'}
              className={'admin-btn-secondary'}
              disabled={isPending}
              onClick={startSetup}
            >
              {t(totpSince ? 'authenticatorAppReplace' : 'authenticatorAppSet')}
            </button>
            {totpSince && (
              <button
                type={'button'}
                className={'admin-btn-danger'}
                disabled={isPending || isLast}
                onClick={disable}
              >
                {t('authenticatorAppRemove')}
              </button>
            )}
          </div>
        )}
        {setup && (
          <form onSubmit={finishSetup} className={'flex flex-col gap-3'}>
            <p className={'type-body-sm text-ink'}>
              {t('authenticatorAppScan')}
            </p>
            {/* 어두운 테마에서도 카메라가 읽도록 흰 바탕에 그린다. */}
            <div className={'w-fit rounded-md bg-white p-3'}>
              <QRCode value={setup.uri} className={'size-44'} />
            </div>
            <p className={'type-body-sm text-ink-muted'}>
              {t('authenticatorAppKey')}{' '}
              <code className={'text-ink break-all'}>{setup.secret}</code>
            </p>
            <label className={'flex max-w-xs flex-col gap-1'}>
              <span className={'admin-field-label'}>
                {t('authenticatorAppCode')}
              </span>
              <input
                name={'code'}
                type={'text'}
                inputMode={'numeric'}
                autoComplete={'one-time-code'}
                required={true}
                className={'admin-input'}
              />
            </label>
            <div className={'flex flex-wrap gap-2'}>
              <button
                type={'submit'}
                className={'admin-btn-primary'}
                disabled={isPending}
              >
                {t('confirm')}
              </button>
              <button
                type={'button'}
                className={'admin-btn-secondary'}
                onClick={() => setSetup(null)}
              >
                {t('cancel')}
              </button>
            </div>
          </form>
        )}
        {recoveryCodes.length > 0 && (
          <div role={'status'} className={'flex flex-col gap-2'}>
            <p className={'type-body-sm text-ink'}>{t('recoveryCodesIntro')}</p>
            <ul
              className={
                'bg-surface-sunken type-body-sm text-ink grid grid-cols-1 gap-1 rounded-md p-3 font-mono sm:grid-cols-2'
              }
            >
              {recoveryCodes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
            <button
              type={'button'}
              className={'admin-btn-secondary self-start'}
              onClick={() => setRecoveryCodes([])}
            >
              {t('recoveryCodesSaved')}
            </button>
          </div>
        )}
      </div>

      {isLast && (
        <p className={'type-caption text-ink-muted'}>
          {t('secondFactorLastOne')}
        </p>
      )}
      {error && (
        <p role={'alert'} className={'type-body-sm text-danger'}>
          {error}
        </p>
      )}
      {stepUp && (
        <SecondFactorDialog
          purpose={stepUp.purpose}
          onClose={() => setStepUp(null)}
          onVerified={() => {
            setStepUp(null)
            stepUp.run()
          }}
        />
      )}
    </div>
  )
}
