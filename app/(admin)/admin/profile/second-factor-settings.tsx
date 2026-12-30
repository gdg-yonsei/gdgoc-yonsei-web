import SecondFactorManager from '@/app/(admin)/admin/profile/second-factor-manager'
import {
  formatAdminDate,
  getAdminLocale,
  getAdminMessages,
} from '@/lib/admin-i18n/server'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { getUserRole } from '@/lib/server/fetcher/admin/get-user-role'
import { listSecondFactors } from '@/lib/server/services/admin/second-factor-settings'

/** 본인이 등록한 패스키와 인증 앱. 최고관리자에게는 로그인에 꼭 필요한 수단이라 마지막 하나를 지울 수 없다. */
export default async function SecondFactorSettings() {
  const session = await requirePermission('get', 'profilePage')
  if (!session) return null
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const [factors, role] = await Promise.all([
    listSecondFactors(session.user.id),
    getUserRole(session.user.id),
  ])
  const isSuperAdmin = role === 'SUPER_ADMIN'
  const date = (value: Date | null) =>
    value
      ? formatAdminDate(value, locale, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          timeZone: 'Asia/Seoul',
        })
      : ''

  return (
    <section
      aria-labelledby={'second-factor-title'}
      className={'admin-card flex w-full flex-col gap-4'}
    >
      <div className={'flex flex-col gap-1'}>
        <h2 id={'second-factor-title'} className={'type-title text-ink'}>
          {t.secondFactorTitle}
        </h2>
        <p className={'type-body-sm text-ink-muted'}>
          {isSuperAdmin ? t.secondFactorIntroSuperAdmin : t.secondFactorIntro}
        </p>
      </div>
      <SecondFactorManager
        isSuperAdmin={isSuperAdmin}
        passkeys={factors.passkeys.map((key) => ({
          id: key.id,
          name: key.name || t.passkeyUnnamed,
          registered: date(key.createdAt),
          usable: key.usable,
        }))}
        totpSince={factors.totpSince ? date(factors.totpSince) : null}
      />
    </section>
  )
}
