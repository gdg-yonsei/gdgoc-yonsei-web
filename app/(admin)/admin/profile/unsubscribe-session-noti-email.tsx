import { requirePermission } from '@/lib/server/permission/require-permission'
import { notFound } from 'next/navigation'
import { getMember } from '@/lib/server/fetcher/admin/get-member'
import { toggleSessionNotificationEmailAction } from '@/app/(admin)/admin/profile/actions'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { cn } from '@/lib/cn'

export default async function UnsubscribeSessionNotiEmailPage() {
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const session = await requirePermission('get', 'profilePage')

  if (!session?.user?.id) {
    notFound()
  }

  const userData = await getMember(session.user.id)
  if (!userData) {
    notFound()
  }

  return (
    <form
      className={'flex w-full items-center justify-center'}
      action={toggleSessionNotificationEmailAction}
    >
      <button
        className={cn(
          'rounded-full border-2 p-2 px-4 text-sm transition-colors',
          userData.sessionNotiEmail
            ? 'border-danger bg-danger-soft text-danger hover:bg-danger-soft'
            : 'border-success bg-success-soft text-success hover:bg-success-soft'
        )}
      >
        {userData.sessionNotiEmail ? t.unsubscribe : t.subscribe}{' '}
        {t.sessionNotificationEmails}
      </button>
    </form>
  )
}
