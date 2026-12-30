/** 감사 로그는 본인 기록이 기본이며, LEAD만 audit=all로 모든 멤버의 기록을 볼 수 있다. */
import Link from 'next/link'
import { forbidden } from 'next/navigation'
import { connection } from 'next/server'
import type { Metadata } from 'next'
import { ChevronLeftIcon } from '@heroicons/react/24/outline'
import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminEmptyState from '@/app/components/admin/empty-state'
import AdminNavigationButton from '@/app/components/admin/admin-navigation-button'
import DisconnectButton from '@/app/(admin)/admin/profile/mcp/disconnect-button'
import { disconnectMcpClientAction } from '@/app/(admin)/admin/profile/mcp/actions'
import {
  MCP_IDENTITY_MESSAGES,
  type McpIdentityMessages,
} from '@/app/(admin)/admin/profile/mcp/messages'
import {
  getAdminLocale,
  getAdminMessages,
  localizeAdminHref,
} from '@/lib/admin-i18n/server'
import type { AdminMessages } from '@/lib/admin-i18n'
import type { Locale } from '@/lib/i18n'
import { cn } from '@/lib/cn'
import { formatInstantDateTime } from '@/lib/format/datetime'
import { fillTemplate } from '@/lib/format/text'
import {
  ACTION_REQUESTS_PATH,
  countLiveActionRequests,
} from '@/lib/mcp/action-requests'
import {
  metadataDocumentHost,
  type RedirectDestination,
} from '@/lib/mcp/consent'
import {
  listMcpAuditLog,
  listMcpConnections,
  type McpAuditEntry,
  type McpConnection,
} from '@/lib/server/services/admin/mcp-connections'
import { getWebActor } from '@/lib/server/services/admin/web-actor'
import { requirePermission } from '@/lib/server/permission/require-permission'
import { isLeadOrAbove } from '@/lib/server/permission/policy'

export const metadata: Metadata = {
  title: 'Connected AI tools',
}

export default async function McpConnectionsPage({
  searchParams,
}: PageProps<'/admin/profile/mcp'>) {
  await connection()
  await requirePermission('get', 'profilePage')
  const [locale, actor, query] = await Promise.all([
    getAdminLocale(),
    getWebActor(),
    searchParams,
  ])
  const t = getAdminMessages(locale)
  if (!actor) forbidden()

  const showAll = query.audit === 'all' && isLeadOrAbove(actor.role)
  const [connections, audit, waitingRequests] = await Promise.all([
    listMcpConnections(actor),
    listMcpAuditLog(actor, { allUsers: showAll }),
    countLiveActionRequests(actor.userId),
  ])

  if (!connections.ok) throw new Error(connections.message)
  if (!audit.ok) throw new Error(audit.message)

  return (
    <AdminDefaultLayout>
      <AdminNavigationButton href={'/admin/profile'}>
        <ChevronLeftIcon className={'size-8'} />
        <p className={'text-lg'}>{t.profile}</p>
      </AdminNavigationButton>
      <div className={'admin-title'}>{t.mcpConnections}</div>
      <p className={'type-body-sm text-ink-muted max-w-prose'}>
        {t.mcpConnectionsDescription}
      </p>
      {waitingRequests > 0 && (
        <div
          className={
            'admin-card flex flex-wrap items-center justify-between gap-3'
          }
        >
          <p className={'type-body-sm text-ink'}>
            {fillTemplate(t.mcpRequestsWaiting, { count: waitingRequests })}
          </p>
          <Link
            href={localizeAdminHref(ACTION_REQUESTS_PATH, locale)}
            className={'admin-btn-secondary'}
          >
            {t.mcpRequestsReview}
          </Link>
        </div>
      )}
      <ConnectionList connections={connections.data} locale={locale} t={t} />

      <section
        aria-labelledby={'mcp-audit-title'}
        className={'flex flex-col gap-3 pt-6'}
      >
        <div className={'flex flex-wrap items-center justify-between gap-2'}>
          <h2 id={'mcp-audit-title'} className={'type-heading-3 text-ink'}>
            {t.mcpAuditLog}
          </h2>
          {isLeadOrAbove(actor.role) && (
            <nav className={'flex gap-1'} aria-label={t.mcpAuditLog}>
              {[
                { all: false, label: t.mcpAuditLogMine },
                { all: true, label: t.mcpAuditLogAll },
              ].map(({ all, label }) => (
                <Link
                  key={label}
                  href={localizeAdminHref(
                    all ? '/admin/profile/mcp?audit=all' : '/admin/profile/mcp',
                    locale
                  )}
                  aria-current={showAll === all ? 'page' : undefined}
                  className={cn(
                    'admin-btn',
                    showAll === all
                      ? 'bg-primary-soft text-primary'
                      : 'text-ink-secondary hover:bg-canvas'
                  )}
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
        </div>
        <p className={'type-body-sm text-ink-muted'}>
          {t.mcpAuditLogDescription}
        </p>
        <AuditTable
          entries={audit.data}
          showUser={showAll}
          locale={locale}
          t={t}
        />
      </section>
    </AdminDefaultLayout>
  )
}

function destinationLabel(
  destination: RedirectDestination,
  identity: McpIdentityMessages
): string {
  if (destination.kind === 'device') return identity.device(destination.address)
  if (destination.kind === 'app') return identity.app(destination.address)
  return destination.address
}

/** client_id에서 사람이 비교할 수 있는 부분. CIMD는 문서 호스트, DCR은 발급된 id의 앞부분이다. */
function clientIdLabel(clientId: string): string {
  return (
    metadataDocumentHost(clientId) ??
    (clientId.length > 12 ? `${clientId.slice(0, 12)}…` : clientId)
  )
}

function ConnectionList({
  connections,
  locale,
  t,
}: {
  connections: McpConnection[]
  locale: Locale
  t: AdminMessages
}) {
  const identity = MCP_IDENTITY_MESSAGES[locale]
  if (connections.length === 0) {
    return (
      <AdminEmptyState
        title={t.mcpNoConnections}
        description={t.mcpNoConnectionsHint}
      />
    )
  }

  return (
    <ul className={'flex flex-col gap-3'} aria-label={t.mcpConnections}>
      {connections.map((connection) => {
        const name = connection.name || t.mcpUnnamedClient
        const destinations = connection.destinations.map((destination) =>
          destinationLabel(destination, identity)
        )
        return (
          <li
            key={connection.clientId}
            className={
              'admin-card flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'
            }
          >
            <div className={'flex min-w-0 flex-col gap-1'}>
              <div className={'type-title text-ink break-words'}>{name}</div>
              {connection.uri && (
                <div className={'type-caption text-ink-muted break-all'}>
                  {connection.uri}
                </div>
              )}
              <div className={'type-caption text-ink-faint'}>
                {identity.declared}
              </div>
              <dl
                className={
                  'type-body-sm text-ink grid grid-cols-[auto_1fr] gap-x-2'
                }
              >
                <dt className={'text-ink-muted'}>
                  {identity.receivesAccessAt}
                </dt>
                <dd className={'break-all'}>{destinations.join(', ')}</dd>
                <dt className={'text-ink-muted'}>
                  {connection.metadataHost
                    ? identity.metadataHost
                    : identity.clientId}
                </dt>
                <dd className={'break-all'}>
                  {clientIdLabel(connection.clientId)}
                </dd>
              </dl>
              <div className={'flex flex-wrap items-center gap-1'}>
                <span className={'admin-field-label'}>{t.mcpScopes}</span>
                {connection.scopes.map((scope) => (
                  <span key={scope} className={'admin-badge-neutral'}>
                    {scope}
                  </span>
                ))}
              </div>
              <dl
                className={
                  'type-caption text-ink-muted grid grid-cols-[auto_1fr] gap-x-2'
                }
              >
                <dt>{t.mcpConnectedAt}</dt>
                <dd>
                  <time dateTime={connection.connectedAt.toISOString()}>
                    {formatInstantDateTime(connection.connectedAt, locale)}
                  </time>
                </dd>
                <dt>{t.mcpLastUsedAt}</dt>
                <dd>
                  {connection.lastUsedAt ? (
                    <time dateTime={connection.lastUsedAt.toISOString()}>
                      {formatInstantDateTime(connection.lastUsedAt, locale)}
                    </time>
                  ) : (
                    t.mcpNeverUsed
                  )}
                </dd>
              </dl>
            </div>
            <DisconnectButton
              action={disconnectMcpClientAction}
              clientId={connection.clientId}
              clientName={name}
              identity={[
                ...destinations,
                clientIdLabel(connection.clientId),
              ].join(', ')}
            />
          </li>
        )
      })}
    </ul>
  )
}

/** 감사 로그 행은 링크가 아니어서 AdminDataTable 대신 같은 표 스타일만 쓴다. */
function AuditTable({
  entries,
  showUser,
  locale,
  t,
}: {
  entries: McpAuditEntry[]
  showUser: boolean
  locale: Locale
  t: AdminMessages
}) {
  if (entries.length === 0) {
    return <AdminEmptyState title={t.mcpAuditEmpty} />
  }

  const columns = [
    { key: 'time', header: t.mcpAuditTime, width: '11rem' },
    ...(showUser
      ? [{ key: 'user', header: t.mcpAuditUser, width: 'minmax(0,1fr)' }]
      : []),
    { key: 'tool', header: t.mcpAuditTool, width: 'minmax(0,1.2fr)' },
    { key: 'result', header: t.mcpAuditResult, width: '10rem' },
    { key: 'client', header: t.mcpAuditClient, width: 'minmax(0,1fr)' },
    { key: 'target', header: t.mcpAuditTarget, width: 'minmax(0,1.4fr)' },
  ]

  return (
    <div
      className={'admin-table'}
      style={
        {
          '--admin-table-cols': columns.map((column) => column.width).join(' '),
        } as React.CSSProperties
      }
    >
      <div className={'admin-table-head'}>
        {columns.map((column) => (
          <div key={column.key}>{column.header}</div>
        ))}
      </div>
      <ul className={'admin-table-body'} aria-label={t.mcpAuditLog}>
        {entries.map((entry) => (
          <li key={entry.id} className={'admin-table-row'}>
            <span className={'admin-table-cell admin-table-cell-primary'}>
              <time dateTime={entry.createdAt.toISOString()}>
                {formatInstantDateTime(entry.createdAt, locale)}
              </time>
            </span>
            {showUser && (
              <span className={'admin-table-cell'} data-label={t.mcpAuditUser}>
                {entry.userName ?? t.notProvided}
              </span>
            )}
            <span className={'admin-table-cell'} data-label={t.mcpAuditTool}>
              <code>{entry.tool}</code>
            </span>
            <span className={'admin-table-cell'} data-label={t.mcpAuditResult}>
              {entry.outcome === 'ok' ? (
                <span className={'admin-badge-success'}>{t.mcpAuditOk}</span>
              ) : (
                <span
                  className={'admin-badge-danger'}
                  title={entry.errorCode ?? ''}
                >
                  {t.mcpAuditError}
                  {entry.errorCode ? ` · ${entry.errorCode}` : ''}
                </span>
              )}
            </span>
            <span className={'admin-table-cell'} data-label={t.mcpAuditClient}>
              {entry.clientName ?? entry.clientId ?? t.notProvided}
              {entry.clientName && entry.clientId && (
                <span className={'text-ink-faint break-all'}>
                  {' '}
                  ({clientIdLabel(entry.clientId)})
                </span>
              )}
            </span>
            <span className={'admin-table-cell'} data-label={t.mcpAuditTarget}>
              {entry.targetId ?? t.notProvided}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
