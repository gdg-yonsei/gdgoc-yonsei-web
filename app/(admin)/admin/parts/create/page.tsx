import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import DataForm from '@/app/components/admin/data-form'
import SubmitButton from '@/app/components/admin/submit-button'
import { createPartAction } from '@/app/(admin)/admin/parts/create/actions'
import {
  getPartMemberOptions,
  selectablePartMemberOptions,
} from '@/lib/server/fetcher/admin/get-part-member-options'
import { Metadata } from 'next'
import PartFormFields from '@/app/(admin)/admin/parts/_components/part-form-fields'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { getAuthSession } from '@/auth'
import { resolveAdminGenerationScope } from '@/lib/server/admin-generation-scope'
import { requirePermission } from '@/lib/server/permission/require-permission'

export const metadata: Metadata = {
  title: 'Create Part',
}

export default async function CreatePartPage() {
  await requirePermission('post', 'parts')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const session = await getAuthSession()
  const resolvedScope = session?.user?.id
    ? await resolveAdminGenerationScope(session.user.id)
    : null

  if (
    resolvedScope?.scope?.kind !== 'generation' ||
    !resolvedScope.selectedGeneration
  ) {
    return (
      <AdminDefaultLayout>
        <div className={'admin-title'}>
          {t.create} {t.part}
        </div>
        <div className={'admin-panel'}>
          <div className={'font-semibold'}>
            {t.selectSpecificGenerationToCreate}
          </div>
        </div>
      </AdminDefaultLayout>
    )
  }

  const membersData = selectablePartMemberOptions(
    await getPartMemberOptions(),
    {
      canAccessAll: resolvedScope.canAccessAll,
      accessibleGenerationIds: resolvedScope.options.map(({ id }) => id),
    }
  )

  return (
    <AdminDefaultLayout>
      <div className={'admin-title'}>
        {t.create} {t.part}
      </div>
      <DataForm action={createPartAction} className={'admin-form-grid gap-2'}>
        <PartFormFields
          t={t}
          generation={resolvedScope.selectedGeneration}
          members={membersData}
        />
        <SubmitButton />
      </DataForm>
    </AdminDefaultLayout>
  )
}
