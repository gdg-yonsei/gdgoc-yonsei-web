import { eq } from 'drizzle-orm'
import { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ReactNode } from 'react'
import GDGoCYonseiLogo from '@/app/components/svg/gdgoc-yonsei-logo'
import ConsentForm from '@/app/(admin)/auth/mcp-consent/consent-form'
import { CONSENT_MESSAGES } from '@/app/(admin)/auth/mcp-consent/messages'
import { getAuthSession } from '@/auth'
import { db } from '@/db'
import { oauthClient } from '@/db/schema/oauth'
import { getAdminLocale } from '@/lib/admin-i18n/server'
import { getUserRole } from '@/lib/server/fetcher/admin/get-user-role'
import { requireSecondFactor } from '@/lib/server/second-factor/web-session'
import {
  canConnectMcp,
  displayName,
  metadataDocumentHost,
  oauthQueryString,
  redirectDestination,
  selectableScopesFor,
} from '@/lib/mcp/consent'

export const metadata: Metadata = {
  title: 'Connect MCP client',
}

function ConsentCard({ children }: { children: ReactNode }) {
  return (
    <div
      className={
        'bg-canvas flex min-h-dvh w-full items-center justify-center p-4'
      }
    >
      <div
        className={
          'border-hairline bg-surface shadow-soft flex w-full max-w-xl flex-col gap-6 rounded-xl border p-6 sm:p-8'
        }
      >
        <GDGoCYonseiLogo className={'h-8 w-auto self-start'} />
        {children}
      </div>
    </div>
  )
}

function ConsentError({ title, message }: { title: string; message: string }) {
  return (
    <ConsentCard>
      <div className={'flex flex-col gap-2'}>
        <h1 className={'type-heading-2 text-ink'}>{title}</h1>
        <p role={'alert'} className={'type-body-sm text-danger'}>
          {message}
        </p>
      </div>
    </ConsentCard>
  )
}

/** 인가 서버가 보낸 client_id·scope·서명은 표시만 하며, 동의 제출 때 서버가 서명을 검증한다. */
export default async function McpConsentPage({
  searchParams,
}: PageProps<'/auth/mcp-consent'>) {
  const params = await searchParams
  const query = oauthQueryString(params)
  const locale = await getAdminLocale()
  const t = CONSENT_MESSAGES[locale]
  const clientId = typeof params.client_id === 'string' ? params.client_id : ''
  // authorize는 redirect_uri 없는 요청을 받지 않는다. 코드가 갈 곳을 보일 수 없으면 동의를 받지 않는다.
  const destination = redirectDestination(
    typeof params.redirect_uri === 'string' ? params.redirect_uri : undefined
  )
  if (!clientId || !destination) {
    return <ConsentError title={t.errorTitle} message={t.invalidRequest} />
  }

  const session = await getAuthSession()
  if (!session?.user?.id) {
    return redirect(`/auth/sign-in?${query}`)
  }

  await requireSecondFactor(`/auth/mcp-consent?${query}`)
  const role = await getUserRole(session.user.id)
  if (!canConnectMcp(role)) {
    return <ConsentError title={t.errorTitle} message={t.notApproved} />
  }

  const client = await db.query.oauthClient.findFirst({
    where: eq(oauthClient.clientId, clientId),
    columns: { name: true },
  })
  const requestedScopes =
    typeof params.scope === 'string'
      ? params.scope.split(' ').filter(Boolean)
      : []

  return (
    <ConsentCard>
      <ConsentForm
        locale={locale}
        clientName={displayName(client?.name)}
        destination={destination}
        metadataHost={metadataDocumentHost(clientId)}
        requestedScopes={requestedScopes}
        selectableScopes={selectableScopesFor(role)}
      />
    </ConsentCard>
  )
}
