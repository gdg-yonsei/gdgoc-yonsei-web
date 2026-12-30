import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminPageHeader from '@/app/components/admin/page-header'
import ChooseGeneration from '@/app/components/admin/choose-generation'
import { createProjectAction } from '@/app/(admin)/admin/projects/create/actions'
import { getParticipantOptions } from '@/lib/server/fetcher/admin/get-participant-options'
import { getTagNames } from '@/lib/server/services/admin/project-tags'
import { Metadata } from 'next'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { getAuthSession } from '@/auth'
import { resolveAdminGenerationScope } from '@/lib/server/admin-generation-scope'
import ProjectForm from '@/app/(admin)/admin/projects/_components/project-form'
import { requirePermission } from '@/lib/server/permission/require-permission'

export const metadata: Metadata = {
  title: 'Create Project',
}

export default async function CreateProjectPage() {
  await requirePermission('post', 'projects')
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
          title={t.createProject}
          backHref={'/admin/projects'}
          backLabel={t.projects}
        />
        <ChooseGeneration t={t} options={resolvedScope?.options ?? []} />
      </AdminDefaultLayout>
    )
  }

  const [members, tagNames] = await Promise.all([
    getParticipantOptions(),
    getTagNames(),
  ])

  return (
    <AdminDefaultLayout>
      <AdminPageHeader
        title={`${t.createProject} · ${generation.name}`}
        backHref={'/admin/projects'}
        backLabel={t.projects}
      />
      <ProjectForm
        action={createProjectAction}
        generation={generation}
        members={members}
        tagNames={tagNames}
      />
    </AdminDefaultLayout>
  )
}
