import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import { getProject } from '@/lib/server/fetcher/admin/get-project'
import { notFound } from 'next/navigation'
import AdminPageHeader from '@/app/components/admin/page-header'
import { updateProjectAction } from '@/app/(admin)/admin/projects/[projectId]/edit/actions'
import { getParticipantOptions } from '@/lib/server/fetcher/admin/get-participant-options'
import { getTagNames } from '@/lib/server/services/admin/project-tags'
import { Metadata } from 'next'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { requirePermission } from '@/lib/server/permission/require-permission'
import {
  resolveAdminGenerationScope,
  canSwitchToGeneration,
} from '@/lib/server/admin-generation-scope'
import AdminGenerationScopeMismatchNotice from '@/app/components/admin/admin-generation-scope-mismatch-notice'
import { savedVersionKey } from '@/lib/admin/form-version'
import ProjectForm from '@/app/(admin)/admin/projects/_components/project-form'
import { toProjectFormValues } from '@/app/(admin)/admin/projects/_lib/project-form-values'
import { connection } from 'next/server'

export const metadata: Metadata = {
  title: 'Edit Project',
}

export default async function EditProjectPage({
  params,
}: PageProps<'/admin/projects/[projectId]/edit'>) {
  await connection()
  // 작성자 확인에는 프로젝트가 필요하므로, 읽기 전에 화면 권한부터 막는다.
  await requirePermission('get', 'projectsPage')
  const [{ projectId }, locale] = await Promise.all([params, getAdminLocale()])
  const t = getAdminMessages(locale)
  const projectData = await getProject(projectId)

  if (!projectData) {
    notFound()
  }

  const session = await requirePermission(
    'put',
    'projects',
    projectData.authorId
  )

  const updateProjectActionWithProjectId = updateProjectAction.bind(
    null,
    projectId
  )

  const [resolvedScope, membersList, tagNames] = await Promise.all([
    session?.user?.id
      ? resolveAdminGenerationScope(session.user.id)
      : Promise.resolve(null),
    getParticipantOptions(),
    getTagNames(),
  ])
  const actualGeneration = projectData.generation
    ? {
        id: projectData.generation.id,
        name: projectData.generation.name,
      }
    : null

  return (
    <AdminDefaultLayout>
      {actualGeneration && (
        <AdminGenerationScopeMismatchNotice
          actualGeneration={actualGeneration}
          canSwitch={canSwitchToGeneration(resolvedScope, actualGeneration.id)}
          currentScope={resolvedScope?.scope ?? null}
          locale={locale}
        />
      )}
      <AdminPageHeader
        title={[t.editProject, actualGeneration?.name]
          .filter(Boolean)
          .join(' · ')}
        backHref={`/admin/projects/${projectId}`}
        backLabel={(locale === 'ko' && projectData.nameKo) || projectData.name}
      />
      {/* 저장된 버전마다 key를 바꿔, 저장 후 돌아왔을 때 이전 편집 내용 대신 저장된 값을 보여 준다. */}
      <ProjectForm
        key={savedVersionKey(projectData.updatedAt)}
        action={updateProjectActionWithProjectId}
        generation={{
          id: actualGeneration?.id ?? projectData.generationId,
          name: actualGeneration?.name,
        }}
        members={membersList}
        tagNames={tagNames}
        project={toProjectFormValues(projectData)}
      />
    </AdminDefaultLayout>
  )
}
