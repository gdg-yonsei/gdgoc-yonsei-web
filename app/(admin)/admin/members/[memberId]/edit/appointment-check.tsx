import {
  formatAdminDate,
  getAdminLocale,
  getAdminMessages,
} from '@/lib/admin-i18n/server'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { listSecondFactors } from '@/lib/server/services/admin/second-factor-settings'

/**
 * 최고관리자로 올릴 사람이 등록해 둔 확인 수단. 올리는 순간 이 수단들이 그대로 2차 인증이 되므로, 소셜 로그인을 훔친
 * 사람이 미리 넣어 둔 것이 없는지 올리는 사람이 본인에게 묻는다.
 */
export default async function AppointmentCheck({
  memberId,
}: {
  memberId: string
}) {
  await requirePermission('put', 'membersRole')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const { passkeys, totpSince } = await listSecondFactors(memberId)
  const date = (value: Date) =>
    formatAdminDate(value, locale, {
      dateStyle: 'medium',
      timeZone: 'Asia/Seoul',
    })
  const methods = [
    ...passkeys.map((key) => ({
      id: key.id,
      text: [
        `${t.passkeys}: ${key.name || t.passkeyUnnamed}`,
        key.createdAt && date(key.createdAt),
        !key.usable && t.passkeyNotUsable,
      ],
    })),
    ...(totpSince
      ? [{ id: 'totp', text: [t.authenticatorApp, date(totpSince)] }]
      : []),
  ]

  return (
    <section className={'admin-card flex flex-col gap-1 sm:col-span-2'}>
      <h2 className={'admin-field-label'}>{t.appointmentTitle}</h2>
      <p className={'type-body-sm text-ink-muted'}>
        {methods.length > 0 ? t.appointmentIntro : t.appointmentNone}
      </p>
      <ul className={'type-body-sm text-ink list-disc pl-5'}>
        {methods.map(({ id, text }) => (
          <li key={id} className={'break-all'}>
            {text.filter(Boolean).join(' · ')}
          </li>
        ))}
      </ul>
    </section>
  )
}
