import AdminDefaultLayout from '@/app/components/admin/admin-default-layout'
import AdminNavigationButton from '@/app/components/admin/admin-navigation-button'
import { ChevronLeftIcon } from '@heroicons/react/24/outline'
import { getGeneration } from '@/lib/server/fetcher/admin/get-generation'
import { notFound } from 'next/navigation'
import { updateGenerationAction } from '@/app/(admin)/admin/generations/[generationId]/edit/actions'
import DataInput from '@/app/components/admin/data-input'
import SubmitButton from '@/app/components/admin/submit-button'
import DataForm from '@/app/components/admin/data-form'
import { Metadata } from 'next'
import { savedVersionKey } from '@/lib/admin/form-version'
import { getAdminLocale, getAdminMessages } from '@/lib/admin-i18n/server'
import { connection } from 'next/server'
import { requirePermission } from '@/lib/server/permission/require-permission'

export const metadata: Metadata = {
  title: 'Edit Generation',
}

export default async function EditGenerationPage({
  params,
}: PageProps<'/admin/generations/[generationId]/edit'>) {
  await connection()
  await requirePermission('put', 'generations')
  const locale = await getAdminLocale()
  const t = getAdminMessages(locale)
  const { generationId } = await params
  const generationData = await getGeneration(Number(generationId))

  if (!generationData) {
    notFound()
  }

  const updateGenerationActionWithGenerationId = updateGenerationAction.bind(
    null,
    generationId
  )

  return (
    <AdminDefaultLayout>
      <AdminNavigationButton href={`/admin/generations/${generationId}`}>
        <ChevronLeftIcon className={'size-8'} />
        <p className={'text-lg'}>
          {t.generation}: {generationData.name}
        </p>
      </AdminNavigationButton>
      <div className={'admin-title py-4'}>
        {t.edit} {t.generation}: {generationData.name}
      </div>
      {/* 저장된 버전마다 key를 바꿔, 저장 후 돌아왔을 때 이전 편집 내용 대신 저장된 값을 보여 준다. */}
      <DataForm
        key={savedVersionKey(generationData.updatedAt)}
        action={updateGenerationActionWithGenerationId}
        className={'admin-form-grid w-full gap-4'}
      >
        <DataInput
          title={t.generation}
          defaultValue={generationData.name}
          name={'name'}
          placeholder={'Generation Name'}
        />
        <DataInput
          title={t.startTime}
          defaultValue={generationData.startDate}
          name={'startDate'}
          placeholder={'Start Date'}
          type={'date'}
        />
        <DataInput
          title={t.endTime}
          defaultValue={generationData.endDate}
          name={'endDate'}
          placeholder={'End Date'}
          type={'date'}
        />
        <SubmitButton />
      </DataForm>
    </AdminDefaultLayout>
  )
}
