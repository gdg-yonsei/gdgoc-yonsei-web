/** MCP로 요청한 승인·역할 변경·삭제를 본인이 확인하고 확정하는 화면. 대상은 요청에 저장된 글이 아니라 지금 DB의 값으로 보인다. */
import { Fragment } from 'react'
import Link from 'next/link'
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
import {
  formatInstantDate,
  formatInstantDateTime,
  formatLogStamp,
} from '@/lib/format/datetime'
import {
  actionRequestAnchor,
  listActionRequests,
  type PendingActionRequest,
} from '@/lib/mcp/action-requests'
import { displayName } from '@/lib/mcp/consent'
import type { ConfirmationAction, ConfirmationTarget } from '@/lib/mcp/registry'
import { ALL_TOOLS } from '@/lib/mcp/tools'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

export const metadata: Metadata = {
  title: 'Requests from AI tools',
}

const MAX_TARGET_NAME = 200

const ACTION_TITLES: Record<ConfirmationAction, AdminMessageKey> = {
  approveMember: 'mcpRequestApproveMember',
  changeMemberRole: 'mcpRequestChangeMemberRole',
  deleteMember: 'mcpRequestDeleteMember',
  deleteGeneration: 'mcpRequestDeleteGeneration',
  deletePart: 'mcpRequestDeletePart',
  deleteProject: 'mcpRequestDeleteProject',
  deleteSession: 'mcpRequestDeleteSession',
}

const DETAIL_PATHS: Record<ConfirmationAction, string> = {
  approveMember: '/admin/members',
  changeMemberRole: '/admin/members',
  deleteMember: '/admin/members',
  deleteGeneration: '/admin/generations',
  deletePart: '/admin/parts',
  deleteProject: '/admin/projects',
  deleteSession: '/admin/sessions',
}

/** 이름 말고 대상을 알아볼 수 있는 값. 이름이 같은 대상이 여럿이거나 이름이 바뀌었을 수 있다. */
function targetDetails(
  target: ConfirmationTarget,
  locale: Locale,
  t: AdminMessages
): Array<[label: string, value: string]> {
  const { counts = {} } = target
  const rows: Array<[string, string | number | null | undefined]> = [
    [t.email, target.email],
    [t.generation, displayName(target.generation)],
    [t.part, displayName(target.part)],
    [
      t.mcpRequestStartsAt,
      target.startAt && formatLogStamp(target.startAt, locale),
    ],
    [t.author, displayName(target.author)],
    [t.members, counts.members],
    [t.participants, counts.participants],
    [t.parts, counts.parts],
    [t.projects, counts.projects],
    [
      t.createdAt,
      target.createdAt && formatInstantDate(target.createdAt, locale),
    ],
  ]
  return rows.flatMap(([label, value]) =>
    value === null || value === undefined ? [] : [[label, String(value)]]
  )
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
        // 하나를 처리해 목록이 줄면 모두 새로 그린다. 다음 요청의 버튼이 이미 켜진 채 누르던 자리로 올라오지 않게 한다.
        <ul
          key={requests.map((request) => request.id).join()}
          className={'flex flex-col gap-3'}
          aria-label={t.mcpRequests}
        >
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
  const name = target.ok
    ? (displayName(target.data.name, MAX_TARGET_NAME) ?? target.data.id)
    : null
  const nameKo = target.ok
    ? displayName(target.data.nameKo, MAX_TARGET_NAME)
    : null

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
              {name}
              {nameKo && nameKo !== name && (
                <span className={'text-ink-muted font-normal'}>
                  {' '}
                  ({nameKo})
                </span>
              )}
            </div>
            <dl
              className={
                'type-body-sm text-ink grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'
              }
            >
              {targetDetails(target.data, locale, t).map(([label, value]) => (
                <Fragment key={label}>
                  <dt className={'text-ink-muted'}>{label}</dt>
                  <dd className={'break-words'}>{value}</dd>
                </Fragment>
              ))}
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
            {action && (
              <Link
                href={localizeAdminHref(
                  `${DETAIL_PATHS[action]}/${encodeURIComponent(target.data.id)}`,
                  locale
                )}
                className={'type-body-sm text-primary self-start underline'}
              >
                {t.mcpRequestOpenTarget}
              </Link>
            )}
            {request.editedByTool && (
              <p className={'type-body-sm text-ink'}>
                {t.mcpRequestEditedByTool}
              </p>
            )}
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
            {displayName(request.clientName) ?? t.mcpUnnamedClient}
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
        shown={request.shown}
        destructive={deletes}
        label={name ? `${title}, ${name}` : title}
      />
    </li>
  )
}
