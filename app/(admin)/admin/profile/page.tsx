import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import UserProfile from '@/app/(admin)/admin/profile/user-profile'
import { Suspense } from 'react'
import SecondFactorSettings from '@/app/(admin)/admin/profile/second-factor-settings'
import Link from 'next/link'
import { CpuChipIcon, PencilSquareIcon } from '@heroicons/react/24/outline'
import { Metadata } from 'next'
import UnsubscribeSessionNotiEmailPage from '@/app/(admin)/admin/profile/unsubscribe-session-noti-email'
import {
  getAdminLocale,
  getAdminMessages,
  localizeAdminHref,
} from '@/lib/admin-i18n/server'
import { requirePermission } from '@/lib/server/permission/require-permission'

export const metadata: Metadata = {
  title: 'Profile',
}

export default async function ProfilePage() {
  await requirePermission('get', 'profilePage')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)

  return (
    <AdminDefaultLayout>
      <div className={'flex flex-wrap items-center gap-2'}>
        <div className={'admin-title'}>{t.profile}</div>
        <Link
          href={localizeAdminHref('/admin/profile/edit', locale)}
          className={'admin-btn-primary'}
        >
          <PencilSquareIcon className={'size-5'} />
          <p>{t.edit}</p>
        </Link>
        <Link
          href={localizeAdminHref('/admin/profile/mcp', locale)}
          className={'admin-btn-secondary'}
        >
          <CpuChipIcon className={'size-5'} />
          <p>{t.mcpConnections}</p>
        </Link>
      </div>
      <Suspense
        fallback={
          <div role={'status'}>
            <span className={'sr-only'}>{t.loading}</span>
            <div className={'admin-form-grid gap-2 py-4'} aria-hidden={'true'}>
              <div
                className={
                  'bg-surface-sunken mx-auto size-48 animate-pulse rounded-lg motion-reduce:animate-none'
                }
              />
              {new Array(11).fill(0).map((_, i) => (
                <div
                  key={i}
                  className={
                    'bg-surface-sunken h-20 w-full animate-pulse rounded-lg motion-reduce:animate-none'
                  }
                />
              ))}
            </div>
          </div>
        }
      >
        <UserProfile />
      </Suspense>
      <SecondFactorSettings />
      <UnsubscribeSessionNotiEmailPage />
    </AdminDefaultLayout>
  )
}
