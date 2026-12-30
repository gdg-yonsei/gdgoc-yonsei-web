'use client'

/** 세션 등록·수정 폼. 세션 전에 등록하고 끝난 뒤 사진과 참여자를 더하는 순서에 맞춰, 신청에 필요한 항목을 먼저 묻는다. */
import Link from 'next/link'
import { useState } from 'react'
import {
  SESSION_CATEGORY_OPTIONS,
  sessionTypeOptions,
} from '@/app/(admin)/admin/sessions/_lib/session-form-options'
import type {
  SessionFormValues,
  SessionPartOption,
} from '@/app/(admin)/admin/sessions/_lib/session-form-values'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import DataImageInput from '@/app/components/admin/data-image-input'
import DataMultipleImageInput from '@/app/components/admin/data-multiple-image-input'
import {
  BilingualBodyField,
  BilingualTextField,
  CheckField,
  ChoiceField,
  FormSection,
  TextField,
} from '@/app/components/admin/record-form/fields'
import ParticipantsField from '@/app/components/admin/record-form/participants-field'
import RecordForm, {
  type RecordFormAction,
} from '@/app/components/admin/record-form/record-form'
import type { ParticipantOption } from '@/lib/admin/member-options'
import { checkSessionForm, sessionNotes } from '@/lib/admin/record-form-rules'
import { MAX_CAPACITY } from '@/lib/validations/limits'

/** 이 값이 없으면 연도 칸에 여섯 자리까지 들어간다. */
const LATEST = '2100-12-31T23:59'

export default function SessionForm({
  action,
  generationName,
  members,
  parts,
  session,
}: {
  action: RecordFormAction
  generationName: string | undefined
  members: ParticipantOption[]
  parts: SessionPartOption[]
  /** 수정할 때만 있다. */
  session?: SessionFormValues
}) {
  const { messages: t } = useAdminI18n()
  const isNew = !session
  const [partId, setPartId] = useState(String(session?.partId ?? ''))
  // 쓰는 도중 사이드바에서 기수를 바꾸면 고른 파트가 목록에서 사라진다. 그때는 새 기수의 첫 파트가 된다.
  const part = parts.find(({ id }) => String(id) === partId) ?? parts[0]

  return (
    <RecordForm
      action={action}
      check={checkSessionForm}
      notes={(formData) =>
        sessionNotes(formData, {
          isNew,
          wasPublished: session?.displayOnWebsite ?? false,
        })
      }
      labels={{
        nameKo: t.nameKo,
        name: t.nameEn,
        type: t.sessionType,
        category: t.activityCategory,
        startAt: t.startTime,
        endAt: t.endTime,
        locationKo: t.locationKo,
        location: t.locationEn,
        partId: t.part,
        maxCapacity: t.maxCapacity,
        participantId: t.participants,
        descriptionKo: t.descriptionKo,
        description: t.descriptionEn,
        mainImage: t.mainImage,
        contentImages: t.contentImages,
      }}
    >
      <FormSection step={1} title={t.sectionWhat}>
        <BilingualTextField
          ko={{
            name: 'nameKo',
            label: t.nameKo,
            defaultValue: session?.nameKo ?? '',
          }}
          en={{
            name: 'name',
            label: t.nameEn,
            defaultValue: session?.name ?? '',
          }}
        />
        <ChoiceField
          name={'type'}
          label={t.sessionType}
          options={sessionTypeOptions(t)}
          defaultValue={session?.type ?? 'Part Session'}
        />
        <ChoiceField
          name={'category'}
          label={t.activityCategory}
          options={SESSION_CATEGORY_OPTIONS}
          defaultValue={session?.category ?? undefined}
        />
      </FormSection>

      <FormSection step={2} title={t.sectionWhen}>
        <TextField
          name={'startAt'}
          label={t.startTime}
          type={'datetime-local'}
          max={LATEST}
          defaultValue={session?.startAt}
          required
        />
        <TextField
          name={'endAt'}
          label={t.endTime}
          type={'datetime-local'}
          max={LATEST}
          defaultValue={session?.endAt}
          required
        />
        <BilingualTextField
          ko={{
            name: 'locationKo',
            label: t.locationKo,
            defaultValue: session?.locationKo ?? '',
          }}
          en={{
            name: 'location',
            label: t.locationEn,
            defaultValue: session?.location ?? '',
          }}
        />
      </FormSection>

      <FormSection step={3} title={t.sectionWho}>
        <ChoiceField
          name={'partId'}
          label={t.part}
          options={parts.map(({ id, name }) => ({ name, value: String(id) }))}
          defaultValue={String(part?.id ?? '')}
          onChoose={setPartId}
          empty={
            <p className={'type-body-sm text-ink-secondary'}>
              {t.noPartsInGeneration}{' '}
              <Link
                href={'/admin/parts'}
                className={'text-primary underline underline-offset-4'}
              >
                {t.goToParts}
              </Link>
            </p>
          }
        />
        <fieldset
          className={'col-span-full grid gap-x-4 gap-y-3 md:grid-cols-2'}
        >
          <legend className={'admin-field-label'}>{t.signUpScope}</legend>
          <CheckField
            name={'internalOpen'}
            label={t.internalOpen}
            hint={t.internalSessionHint}
            defaultChecked={session?.internalOpen ?? true}
          />
          <CheckField
            name={'publicOpen'}
            label={t.publicOpen}
            hint={t.publicSessionHint}
            defaultChecked={session?.publicOpen ?? false}
          />
        </fieldset>
        <TextField
          name={'maxCapacity'}
          label={t.maxCapacity}
          type={'number'}
          inputMode={'numeric'}
          min={1}
          max={MAX_CAPACITY}
          defaultValue={session?.maxCapacity || ''}
          required
        />
        <ParticipantsField
          name={'participantId'}
          label={t.participants}
          {...(isNew ? { hint: t.participantsNewHint } : {})}
          members={members}
          defaultValue={session?.participantIds ?? []}
          generationName={generationName}
          quickAdd={
            part && part.memberIds.length > 0
              ? { label: t.addWholePart, ids: part.memberIds }
              : undefined
          }
        />
      </FormSection>

      <FormSection step={4} title={t.sectionAbout}>
        <BilingualBodyField
          bodies={[
            {
              name: 'descriptionKo',
              label: t.descriptionKo,
              placeholder: '세션 설명을 한국어로 작성하세요.',
              lang: 'ko',
              defaultValue: session?.descriptionKo ?? '',
            },
            {
              name: 'description',
              label: t.descriptionEn,
              placeholder: 'Write the session description in English.',
              lang: 'en',
              defaultValue: session?.description ?? '',
            },
          ]}
        />
      </FormSection>

      <FormSection step={5} title={t.sectionWebsite}>
        <div className={'col-span-full'}>
          <CheckField
            name={'displayOnWebsite'}
            label={t.displayOnWebsite}
            hint={t.displayOnWebsiteHint}
            defaultChecked={session?.displayOnWebsite ?? false}
          />
        </div>
        <DataImageInput
          title={t.mainImage}
          name={'mainImage'}
          baseUrl={'/api/admin/sessions/main-image'}
          defaultValue={session?.mainImage}
          hint={
            isNew ? t.sessionCreateImageHint : t.sessionPublicationImageHint
          }
        >
          {t.selectImage}
        </DataImageInput>
        <DataMultipleImageInput
          title={t.contentImages}
          name={'contentImages'}
          baseUrl={'/api/admin/sessions/content-image'}
          defaultValue={session?.images ?? []}
          {...(isNew ? { hint: t.contentImagesLaterHint } : {})}
        >
          {t.selectImage}
        </DataMultipleImageInput>
      </FormSection>
    </RecordForm>
  )
}
