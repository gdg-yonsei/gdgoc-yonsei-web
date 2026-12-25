import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminPageHeader from '@/app/components/admin/page-header'
import AdminEmptyState from '@/app/components/admin/empty-state'
import { getPendingMembers } from '@/lib/server/fetcher/admin/get-pending-members'
import AcceptForm from '@/app/(admin)/admin/members/accept/accept-form'
import SiteImage from '@/app/components/site-image'
import { Metadata } from 'next'
import DeleteForm from '@/app/(admin)/admin/members/accept/delete-form'
import {
  formatAdminDate,
  getAdminLocale,
  getAdminMessages,
} from '@/lib/admin-i18n/server'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { allowedUserImage } from '@/lib/image-url'

export const metadata: Metadata = {
  title: 'Approve Members',
}

export default async function AcceptMemberPage() {
  await requirePermission('put', 'membersRole')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const unacceptedMembers = await getPendingMembers()

  return (
    <AdminDefaultLayout>
      <AdminPageHeader
        title={t.approveMember}
        backHref={'/admin/members'}
        backLabel={t.members}
      />
      <div className={'flex w-full flex-col gap-2'}>
        {unacceptedMembers.length === 0 && (
          <AdminEmptyState title={t.noUsersToApprove} />
        )}
        {unacceptedMembers.map((member) => (
          <div
            key={member.id}
            className={
              'border-hairline bg-surface flex flex-col gap-3 rounded-lg border p-3 lg:flex-row lg:items-center lg:justify-between'
            }
          >
            <div className={'flex min-w-0 items-center gap-2.5'}>
              <SiteImage
                src={
                  // 승인 전 계정의 이미지 값은 누구나 정할 수 있어 허용 목록 밖이면 기본 이미지를 쓴다.
                  allowedUserImage(member.image) ?? '/default-user-profile.png'
                }
                alt={''}
                width={100}
                height={100}
                className={'size-10 shrink-0 rounded-lg object-cover'}
              />
              <div className={'flex min-w-0 flex-col gap-0.5'}>
                <div className={'type-body-sm text-ink truncate font-semibold'}>
                  {member.name}
                </div>
                <div className={'type-caption text-ink-subtle truncate'}>
                  {member.email}
                </div>
                {(member.githubId ||
                  member.instagramId ||
                  member.linkedInId) && (
                  <div className={'type-caption text-ink-subtle truncate'}>
                    {[
                      member.githubId ? `GitHub: ${member.githubId}` : null,
                      member.instagramId ? `IG: ${member.instagramId}` : null,
                      member.linkedInId ? `LinkedIn` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
                <div className={'type-caption text-ink-subtle'}>
                  {t.createdAt}:{' '}
                  {formatAdminDate(member.createdAt, locale, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    timeZone: 'Asia/Seoul',
                  })}
                </div>
              </div>
            </div>
            {/* 좁은 화면에서 버튼이 압축되어 라벨이 줄바꿈되지 않도록 감싼다. */}
            <div className={'flex flex-wrap items-center gap-2'}>
              <AcceptForm userId={member.id} />
              <DeleteForm userId={member.id} />
            </div>
          </div>
        ))}
      </div>
    </AdminDefaultLayout>
  )
}
