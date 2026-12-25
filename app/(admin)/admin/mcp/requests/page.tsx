/** MCP로 요청한 승인·역할 변경·삭제를 본인이 확인하고 확정하는 화면. 대상은 요청에 저장된 글이 아니라 지금 DB의 값으로 보인다. */
import { forbidden } from 'next/navigation'
import { connection } from 'next/server'
import type { Metadata } from 'next'
import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminEmptyState from '@/app/components/admin/empty-state'
import AdminPageHeader from '@/app/components/admin/page-header'
import DecisionForm from '@/app/(admin)/admin/mcp/requests/decision-form'
import {
  getAdminLocale,
  getAdminMessages,
  localizeAdminHref,
} from '@/lib/admin-i18n/server'
import type { AdminMessageKey, AdminMessages } from '@/lib/admin-i18n'
import type { Locale } from '@/lib/i18n'
import { formatInstantDateTime } from '@/lib/format/datetime'
import {
  actionRequestAnchor,
  listActionRequests,
  type PendingActionRequest,
} from '@/lib/mcp/action-requests'
import { displayClientName } from '@/lib/mcp/consent'
import type { ConfirmationAction } from '@/lib/mcp/registry'
import { ALL_TOOLS } from '@/lib/mcp/tools'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

export const metadata: Metadata = {
  title: 'Requests from AI tools',
}

const ACTION_TITLES: Record<ConfirmationAction, AdminMessageKey> = {
  approveMember: 'mcpRequestApproveMember',
  changeMemberRole: 'mcpRequestChangeMemberRole',
  deleteMember: 'mcpRequestDeleteMember',
  deleteGeneration: 'mcpRequestDeleteGeneration',
  deletePart: 'mcpRequestDeletePart',
  deleteProject: 'mcpRequestDeleteProject',
  deleteSession: 'mcpRequestDeleteSession',
}

export default async function McpRequestsPage() {
  await connection()
  await requirePermission('get', 'adminPage')
  const [locale, actor] = await Promise.all([getAdminLocale(), getWebActor()])
  if (!actor) forbidden()
  const t = getAdminMessages(locale)
  const requests = await listActionRequests(actor, ALL_TOOLS)

  return (
    <AdminDefaultLayout className={'gap-6'}>
      <AdminPageHeader
        title={t.mcpRequests}
        description={t.mcpRequestsDescription}
        backHref={localizeAdminHref('/admin/profile/mcp', locale)}
        backLabel={t.mcpConnections}
      />
      {requests.length === 0 ? (
        <AdminEmptyState
          title={t.mcpRequestsEmpty}
          description={t.mcpRequestsEmptyHint}
        />
      ) : (
        <ul className={'flex flex-col gap-3'} aria-label={t.mcpRequests}>
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              locale={locale}
              t={t}
            />
          ))}
        </ul>
      )}
    </AdminDefaultLayout>
  )
}

function RequestCard({
  request,
  locale,
  t,
}: {
  request: PendingActionRequest
  locale: Locale
  t: AdminMessages
}) {
  const { action, target } = request
  const title = action ? t[ACTION_TITLES[action]] : request.tool
  const deletes = action?.startsWith('delete') ?? false

  return (
    // 확정 주소의 앵커로 열면 그 요청에 테두리가 생긴다.
    <li
      id={actionRequestAnchor(request.id)}
      className={
        'admin-card target:border-primary target:ring-primary/25 flex scroll-mt-24 flex-col gap-4 target:ring-2 sm:flex-row sm:items-start sm:justify-between'
      }
    >
      <div className={'flex min-w-0 flex-col gap-2'}>
        <h2 className={'type-title text-ink'}>{title}</h2>
        {target.ok ? (
          <>
            <div className={'type-body text-ink font-semibold break-words'}>
              {target.data.name}
              {target.data.nameKo &&
                target.data.nameKo !== target.data.name && (
                  <span className={'text-ink-muted font-normal'}>
                    {' '}
                    ({target.data.nameKo})
                  </span>
                )}
            </div>
            <dl
              className={
                'type-body-sm text-ink grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'
              }
            >
              {target.data.email && (
                <>
                  <dt className={'text-ink-muted'}>{t.email}</dt>
                  <dd className={'break-all'}>{target.data.email}</dd>
                </>
              )}
              {target.data.generation && (
                <>
                  <dt className={'text-ink-muted'}>{t.generation}</dt>
                  <dd className={'break-words'}>{target.data.generation}</dd>
                </>
              )}
              {target.data.role && (
                <>
                  <dt className={'text-ink-muted'}>{t.mcpRequestRoleNow}</dt>
                  <dd>
                    <span className={'admin-badge-neutral'}>
                      {target.data.role}
                    </span>
                  </dd>
                </>
              )}
              {target.data.nextRole && (
                <>
                  <dt className={'text-ink-muted'}>{t.mcpRequestRoleAfter}</dt>
                  <dd>
                    <span className={'admin-badge-primary'}>
                      {target.data.nextRole}
                    </span>
                  </dd>
                </>
              )}
            </dl>
            {deletes && (
              <p className={'type-body-sm text-danger'}>
                {t.mcpRequestIrreversible}
                {action === 'deleteGeneration' &&
                  ` ${t.mcpRequestDeleteGenerationNote}`}
              </p>
            )}
          </>
        ) : (
          <p className={'type-body-sm text-ink-muted'}>
            {target.code === 'NOT_FOUND'
              ? t.mcpRequestTargetGone
              : t.mcpRequestNotAllowed}
          </p>
        )}
        <dl
          className={
            'type-caption text-ink-muted grid grid-cols-[auto_1fr] gap-x-2'
          }
        >
          <dt>{t.mcpRequestFrom}</dt>
          <dd className={'break-words'}>
            {displayClientName(request.clientName) ?? t.mcpUnnamedClient}
          </dd>
          <dt>{t.mcpRequestedAt}</dt>
          <dd>
            <time dateTime={request.createdAt.toISOString()}>
              {formatInstantDateTime(request.createdAt, locale)}
            </time>
          </dd>
        </dl>
      </div>
      <DecisionForm
        requestId={request.id}
        canConfirm={target.ok}
        destructive={deletes}
        label={target.ok ? `${title}, ${target.data.name}` : title}
      />
    </li>
  )
}
