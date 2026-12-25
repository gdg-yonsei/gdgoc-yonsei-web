/** 분석 영역의 권한 경계(get analyticsPage)와 공통 머리: 제목, 수집 이상 알림, 필터 바, 탭. 필터 바·탭은 searchParams를 읽어 Suspense가 필요하다. */
import { Suspense, type ReactNode } from 'react'
import FilterBar from '@/app/(admin)/admin/analytics/_components/filter-bar'
import AnalyticsTabs from '@/app/(admin)/admin/analytics/_components/analytics-tabs'
import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminPageHeader from '@/app/components/admin/page-header'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { getStorageGauge } from '@/lib/server/analytics/collect/capacity'
import { requirePermission } from '@/lib/server/permission/require-permission'

const COLLECT_NOTICES = {
  full: 'analyticsStorageFull',
  'almost-full': 'analyticsStorageAlmostFull',
  dropped: 'analyticsEventsDropped',
} as const

export default async function AnalyticsLayout({
  children,
}: {
  children: ReactNode
}) {
  await requirePermission('get', 'analyticsPage')
  const [locale, notice] = await Promise.all([
    getAdminLocale(),
    getStorageGauge().notice(new Date()),
  ])
  const t = getAdminMessages(locale)

  return (
    <AdminDefaultLayout>
      <AdminPageHeader
        title={t.analytics}
        description={t.analyticsDescription}
      />
      {notice && (
        <p
          role={'status'}
          className={'admin-card border-danger/40 type-body-sm text-ink'}
        >
          {t[COLLECT_NOTICES[notice]]}
        </p>
      )}
      <Suspense fallback={null}>
        <FilterBar />
        <AnalyticsTabs />
      </Suspense>
      {children}
    </AdminDefaultLayout>
  )
}
