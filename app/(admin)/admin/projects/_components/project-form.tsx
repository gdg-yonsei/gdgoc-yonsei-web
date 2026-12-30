'use client'

/** 프로젝트 등록·수정 폼. 운영진뿐 아니라 일반 멤버도 자기 프로젝트를 등록할 때 쓴다. */
import type { ProjectFormValues } from '@/app/(admin)/admin/projects/_lib/project-form-values'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import DataImageInput from '@/app/components/admin/data-image-input'
import DataMultipleImageInput from '@/app/components/admin/data-multiple-image-input'
import {
  BilingualBodyField,
  BilingualTextField,
  FormSection,
  TextField,
} from '@/app/components/admin/record-form/fields'
import ParticipantsField from '@/app/components/admin/record-form/participants-field'
import RecordForm, {
  type RecordFormAction,
} from '@/app/components/admin/record-form/record-form'
import TagsInput from '@/app/components/admin/tags-input'
import type { ParticipantOption } from '@/lib/admin/member-options'
import {
  checkProjectForm,
  type RecordNote,
} from '@/lib/admin/record-form-rules'

// 프로젝트에는 비공개 상태가 없어 등록하면 바로 공개된다.
const NEW_PROJECT_NOTES: RecordNote[] = [
  { key: 'noteProjectPublished', tone: 'info' },
]

export default function ProjectForm({
  action,
  generation,
  members,
  tagNames,
  project,
}: {
  action: RecordFormAction
  generation: { id: number | null; name: string | undefined }
  members: ParticipantOption[]
  tagNames: string[]
  /** 수정할 때만 있다. */
  project?: ProjectFormValues
}) {
  const { messages: t } = useAdminI18n()

  return (
    <RecordForm
      action={action}
      check={checkProjectForm}
      notes={() => (project ? [] : NEW_PROJECT_NOTES)}
      labels={{
        nameKo: t.nameKo,
        name: t.nameEn,
        descriptionKo: t.descriptionKo,
        description: t.descriptionEn,
        participants: t.participants,
        repoUrl: t.repositoryUrl,
        demoUrl: t.demoUrl,
        contentKo: t.contentKo,
        content: t.contentEn,
        mainImage: t.mainImage,
        contentImages: t.contentImages,
      }}
    >
      <input
        type={'hidden'}
        name={'generationId'}
        value={String(generation.id ?? '')}
      />
      <FormSection step={1} title={t.sectionNames}>
        <BilingualTextField
          ko={{
            name: 'nameKo',
            label: t.nameKo,
            defaultValue: project?.nameKo ?? '',
          }}
          en={{
            name: 'name',
            label: t.nameEn,
            defaultValue: project?.name ?? '',
          }}
        />
        <BilingualTextField
          multiline
          ko={{
            name: 'descriptionKo',
            label: t.descriptionKo,
            defaultValue: project?.descriptionKo ?? '',
          }}
          en={{
            name: 'description',
            label: t.descriptionEn,
            defaultValue: project?.description ?? '',
          }}
        />
      </FormSection>

      <FormSection step={2} title={t.participants}>
        <ParticipantsField
          name={'participants'}
          label={t.participants}
          required
          members={members}
          defaultValue={project?.participantIds ?? []}
          generationName={generation.name}
        />
      </FormSection>

      <FormSection step={3} title={t.sectionLinks}>
        <TextField
          name={'repoUrl'}
          label={t.repositoryUrl}
          type={'url'}
          placeholder={'https://github.com/gdg-yonsei/...'}
          defaultValue={project?.repoUrl ?? ''}
        />
        <TextField
          name={'demoUrl'}
          label={t.demoUrl}
          type={'url'}
          placeholder={'https://...'}
          defaultValue={project?.demoUrl ?? ''}
        />
        <TagsInput defaultValue={project?.tags ?? []} suggestions={tagNames} />
      </FormSection>

      <FormSection step={4} title={t.content}>
        <BilingualBodyField
          bodies={[
            {
              name: 'contentKo',
              label: t.contentKo,
              placeholder: '프로젝트 내용을 한국어로 작성하세요.',
              lang: 'ko',
              defaultValue: project?.contentKo ?? '',
            },
            {
              name: 'content',
              label: t.contentEn,
              placeholder: 'Write the project content in English.',
              lang: 'en',
              defaultValue: project?.content ?? '',
            },
          ]}
        />
      </FormSection>

      <FormSection step={5} title={t.sectionImages}>
        <DataImageInput
          title={t.mainImage}
          name={'mainImage'}
          baseUrl={'/api/admin/projects/main-image'}
          defaultValue={project?.mainImage}
          required
        >
          {t.selectImage}
        </DataImageInput>
        <DataMultipleImageInput
          title={t.contentImages}
          name={'contentImages'}
          baseUrl={'/api/admin/projects/content-image'}
          defaultValue={project?.images ?? []}
          required
        >
          {t.selectImage}
        </DataMultipleImageInput>
      </FormSection>
    </RecordForm>
  )
}
