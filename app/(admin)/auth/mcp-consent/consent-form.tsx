'use client'

import { useEffect, useState, useTransition } from 'react'
import { authClient } from '@/lib/auth-client'
import type { Locale } from '@/lib/i18n'
import type { RedirectDestination } from '@/lib/mcp/consent'
import {
  CONSENT_MESSAGES,
  type ConsentMessages,
} from '@/app/(admin)/auth/mcp-consent/messages'

/** 동의 API 응답. Better Auth 버전에 따라 이동 주소 필드 이름이 다르다. */
type ConsentResponse = {
  redirect_uri?: string
  url?: string
  redirect?: boolean
} | null

function redirectTarget(data: ConsentResponse): string | undefined {
  return data?.redirect_uri ?? data?.url
}

// 다른 창이 닫히며 떨어지는 두 번째 클릭(더블클릭재킹)이 Allow에 닿지 않게, 화면이 보이고
// 이만큼 지나야 Allow가 동작한다. 포커스가 바뀌거나 가려지면 처음부터 다시 센다. 덮고 있던 창이 닫히면
// 클릭보다 먼저 포커스가 옮겨 오므로 `document.hasFocus()`는 보지 않는다(앱 안 브라우저는 늘 false일 수 있다).
const ARM_DELAY_MS = 1000

function useArmed(): boolean {
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    let timer: number | undefined
    const arm = () => {
      window.clearTimeout(timer)
      if (document.visibilityState === 'visible') {
        timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS)
      }
    }
    const restart = () => {
      setArmed(false)
      arm()
    }

    arm()
    window.addEventListener('focus', restart)
    window.addEventListener('blur', restart)
    document.addEventListener('visibilitychange', restart)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', restart)
      window.removeEventListener('blur', restart)
      document.removeEventListener('visibilitychange', restart)
    }
  }, [])

  return armed
}

function destinationText(
  destination: RedirectDestination,
  t: ConsentMessages
): { value: string; note?: string } {
  if (destination.kind === 'device') {
    return {
      value: t.destinationDevice(destination.address),
      note: t.destinationDeviceNote,
    }
  }
  if (destination.kind === 'app') {
    return {
      value: t.destinationApp(destination.address),
      note: t.destinationAppNote,
    }
  }
  return { value: destination.address }
}

/**
 * 현재 역할로 권한이 생기는 스코프만 표시하고, 승인 뒤 인가 코드가 붙은 redirect_uri로 이동한다.
 * 이름은 등록자가 정한 값이라 확인되지 않은 자기 소개로만 보이고, 실제로 코드를 받는 곳과
 * (CIMD면) 메타데이터를 받은 호스트를 같은 비중으로 보인다.
 */
export default function ConsentForm({
  locale,
  clientName,
  destination,
  metadataHost,
  requestedScopes,
  selectableScopes,
}: {
  locale: Locale
  clientName: string | null
  destination: RedirectDestination
  metadataHost: string | null
  requestedScopes: string[]
  selectableScopes: string[]
}) {
  const t = CONSENT_MESSAGES[locale]
  const offered = requestedScopes.filter((scope) =>
    selectableScopes.includes(scope)
  )
  const unavailable = requestedScopes.filter(
    (scope) => scope.startsWith('gyms:') && !selectableScopes.includes(scope)
  )
  // 삭제·승인·역할 변경은 본인이 직접 켰을 때만 준다.
  const [selected, setSelected] = useState<string[]>(
    offered.filter((scope) => scope !== 'gyms:admin')
  )
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const armed = useArmed()
  const sentTo = destinationText(destination, t)

  function submit(accept: boolean) {
    setError(null)
    startTransition(async () => {
      const scope = [
        ...offered.filter((item) => selected.includes(item)),
        ...(requestedScopes.includes('offline_access')
          ? ['offline_access']
          : []),
      ].join(' ')
      const result = await authClient.oauth2.consent(
        accept ? { accept, scope } : { accept }
      )
      const data: ConsentResponse = result.data
      const target = redirectTarget(data)
      if (result.error || !target) {
        setError(result.error?.message ?? t.requestFailed)
        return
      }
      // `url`과 `redirect: true`가 함께 오면 인증 클라이언트가 이미 이동을 시작했다. 여기서 또 이동하면
      // 한 번만 쓸 수 있는 코드가 앱에 두 번 가서, 연결되고도 실패한 것으로 보인다.
      if (data?.url && data.redirect) return
      window.location.assign(target)
    })
  }

  return (
    <div className={'flex flex-col gap-6'} lang={locale}>
      <div className={'flex flex-col gap-1'}>
        <h1 className={'type-heading-2 text-ink'}>{t.title}</h1>
        <p className={'type-body-sm text-ink-muted'}>{t.intro}</p>
      </div>

      <dl className={'flex flex-col gap-4'}>
        <div className={'flex flex-col gap-1'}>
          <dt className={'type-caption text-ink-muted'}>{t.declaredName}</dt>
          <dd className={'type-title text-ink break-words'}>
            {clientName ?? t.noName}
          </dd>
          <dd className={'type-caption text-ink-muted'}>
            {t.declaredNameNote}
          </dd>
        </div>
        <div className={'flex flex-col gap-1'}>
          <dt className={'type-caption text-ink-muted'}>{t.destination}</dt>
          <dd className={'type-title text-ink break-all'}>{sentTo.value}</dd>
          {sentTo.note && (
            <dd className={'type-caption text-ink-muted'}>{sentTo.note}</dd>
          )}
        </div>
        {metadataHost ? (
          <div className={'flex flex-col gap-1'}>
            <dt className={'type-caption text-ink-muted'}>{t.metadataHost}</dt>
            <dd className={'type-title text-ink break-all'}>{metadataHost}</dd>
          </div>
        ) : (
          <p className={'type-caption text-ink-muted'}>{t.registered}</p>
        )}
      </dl>

      <fieldset className={'flex flex-col gap-3'}>
        <legend className={'type-title text-ink mb-2'}>{t.permissions}</legend>
        {offered.map((scope) => {
          const label = t.scopes[scope as keyof typeof t.scopes] as
            { title: string; detail: string } | undefined
          return (
            <label
              key={scope}
              className={
                'border-hairline flex items-start gap-3 rounded-lg border p-3'
              }
            >
              <input
                type={'checkbox'}
                className={'mt-1 size-4'}
                checked={selected.includes(scope)}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked
                      ? [...current, scope]
                      : current.filter((item) => item !== scope)
                  )
                }
              />
              <span className={'flex flex-col'}>
                <span className={'type-body text-ink'}>
                  {label?.title ?? scope}{' '}
                  <code className={'type-caption text-ink-faint'}>{scope}</code>
                </span>
                <span className={'type-caption text-ink-muted'}>
                  {label?.detail}
                </span>
              </span>
            </label>
          )
        })}
        {offered.includes('gyms:admin') && (
          <p className={'type-caption text-ink-faint'}>{t.adminOff}</p>
        )}
        {unavailable.length > 0 && (
          <p className={'type-caption text-ink-faint'}>
            {t.unavailable} {unavailable.join(', ')}
          </p>
        )}
        <p className={'type-caption text-ink-faint'}>{t.roleLimit}</p>
      </fieldset>

      {error && (
        <p role={'alert'} className={'type-body-sm text-danger'}>
          {error}
        </p>
      )}

      <div className={'flex flex-col gap-2 sm:flex-row sm:justify-end'}>
        <button
          type={'button'}
          className={'admin-btn-secondary'}
          disabled={isPending}
          aria-busy={isPending}
          onClick={() => submit(false)}
        >
          {t.deny}
        </button>
        {/* 켜지기 전에도 키보드 포커스와 스크린 리더 탐색에 남도록 disabled 대신 aria-disabled를 쓴다. */}
        <button
          type={'button'}
          className={
            armed
              ? 'admin-btn-primary'
              : 'admin-btn-primary cursor-not-allowed opacity-60'
          }
          disabled={isPending || selected.length === 0}
          aria-disabled={!armed}
          aria-busy={isPending}
          onClick={() => {
            if (armed) submit(true)
          }}
        >
          {t.allow}
        </button>
      </div>
    </div>
  )
}
