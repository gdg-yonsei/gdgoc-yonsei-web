import {
  BookOpenIcon,
  CodeBracketIcon,
  DocumentTextIcon,
  UserPlusIcon,
  UsersIcon,
} from '@heroicons/react/24/outline'
import AdminStatTile from '@/app/components/admin/stat-tile'
import { getAdminStats } from '@/lib/server/fetcher/admin/get-admin-stats'
import { type AdminGenerationScope } from '@/lib/server/admin-generation-scope'
import { localizeAdminHref, type AdminMessages } from '@/lib/admin-i18n'
import { Locale } from '@/lib/i18n'
import { requirePermission } from '@/lib/server/permission/require-permission'

/** scope가 null이면 접근할 수 있는 기수가 없어 통계가 0이다. 가입 대기 수는 승인 권한이 있는 관리자에게만 표시한다. */
export default async function DashboardStats({
  scope,
  locale,
  t,
  showPendingApprovals = false,
}: {
  scope: AdminGenerationScope | null
  locale: Locale
  t: AdminMessages
  showPendingApprovals?: boolean
}) {
  await requirePermission('get', 'adminPage')
  const stats = await getAdminStats(scope)

  const tiles = [
    {
      key: 'members',
      label: t.totalMembers,
      value: stats.members,
      href: localizeAdminHref('/admin/members', locale),
      icon: UsersIcon,
    },
    {
      key: 'sessions',
      label: t.totalSessions,
      value: stats.sessions,
      href: localizeAdminHref('/admin/sessions', locale),
      icon: BookOpenIcon,
    },
    {
      key: 'projects',
      label: t.totalProjects,
      value: stats.projects,
      href: localizeAdminHref('/admin/projects', locale),
      icon: DocumentTextIcon,
    },
    {
      key: 'parts',
      label: t.totalParts,
      value: stats.parts,
      href: localizeAdminHref('/admin/parts', locale),
      icon: CodeBracketIcon,
    },
  ]

  if (showPendingApprovals) {
    tiles.push({
      key: 'pendingApprovals',
      label: t.pendingApprovals,
      value: stats.pendingApprovals,
      href: localizeAdminHref('/admin/members/accept', locale),
      icon: UserPlusIcon,
    })
  }

  return (
    <div className={'grid grid-cols-2 gap-3 lg:grid-cols-5'}>
      {tiles.map((tile) => (
        <AdminStatTile
          key={tile.key}
          label={tile.label}
          value={tile.value}
          href={tile.href}
          icon={tile.icon}
        />
      ))}
    </div>
  )
}

export function DashboardStatsSkeleton({ label }: { label: string }) {
  return (
    <div role={'status'}>
      <span className={'sr-only'}>{label}</span>
      <div
        className={'grid grid-cols-2 gap-3 lg:grid-cols-5'}
        aria-hidden={'true'}
      >
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            className={
              'border-hairline bg-surface flex flex-col gap-2 rounded-lg border p-4'
            }
          >
            <div
              className={
                'bg-surface-sunken h-3 w-16 animate-pulse rounded motion-reduce:animate-none'
              }
            />
            <div
              className={
                'bg-surface-sunken h-9 w-12 animate-pulse rounded motion-reduce:animate-none'
              }
            />
          </div>
        ))}
      </div>
    </div>
  )
}
