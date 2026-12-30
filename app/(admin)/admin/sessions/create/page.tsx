import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminPageHeader from '@/app/components/admin/page-header'
import ChooseGeneration from '@/app/components/admin/choose-generation'
import { createSessionAction } from '@/app/(admin)/admin/sessions/create/actions'
import { Metadata } from 'next'
import { getParticipantOptions } from '@/lib/server/fetcher/admin/get-participant-options'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { getAuthSession } from '@/auth'
import { resolveAdminGenerationScope } from '@/lib/server/admin-generation-scope'
import { getGeneration } from '@/lib/server/fetcher/admin/get-generation'
import SessionForm from '@/app/(admin)/admin/sessions/_components/session-form'
import { toSessionPartOptions } from '@/app/(admin)/admin/sessions/_lib/session-form-values'
import { requirePermission } from '@/lib/server/permission/require-permission'

export const metadata: Metadata = {
  title: 'Create Session',
}

export default async function CreateSessionPage() {
  await requirePermission('post', 'sessions')
  const [locale, session] = await Promise.all([
    getAdminLocale(),
    getAuthSession(),
  ])
  const t = getAdminMessages(locale)
  const resolvedScope = session?.user?.id
    ? await resolveAdminGenerationScope(session.user.id)
    : null
  const generation = resolvedScope?.selectedGeneration

  if (!generation) {
    return (
      <AdminDefaultLayout>
        <AdminPageHeader
          title={t.createSession}
          backHref={'/admin/sessions'}
          backLabel={t.sessions}
        />
        <ChooseGeneration t={t} options={resolvedScope?.options ?? []} />
      </AdminDefaultLayout>
    )
  }

  const [generationData, members] = await Promise.all([
    getGeneration(generation.id),
    getParticipantOptions(),
  ])

  return (
    <AdminDefaultLayout>
      <AdminPageHeader
        title={`${t.createSession} · ${generation.name}`}
        backHref={'/admin/sessions'}
        backLabel={t.sessions}
      />
      <SessionForm
        action={createSessionAction}
        generationName={generation.name}
        members={members}
        parts={toSessionPartOptions(generationData)}
      />
    </AdminDefaultLayout>
  )
}
