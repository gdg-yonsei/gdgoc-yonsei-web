'use client'

/** 세션·프로젝트 참여자 선택기. 고른 사람을 위에 모으고, 아래에서 이름·기수·파트로 찾는다.
 * 선택한 id는 name 필드에 JSON으로 제출한다. */
import { useId, useState } from 'react'
import { CheckIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import MemberFilterControls, {
  useMemberFilters,
} from '@/app/components/admin/member-filter-controls'
import {
  FieldError,
  Hint,
  RequiredMark,
  useDescription,
} from '@/app/components/admin/record-form/fields'
import HiddenValue from '@/app/components/admin/record-form/hidden-value'
import {
  findMembership,
  memberDisplayName,
  type ParticipantOption,
} from '@/lib/admin/member-options'
import { cn } from '@/lib/cn'
import { fillTemplate } from '@/lib/format/text'

export default function ParticipantsField({
  name,
  label,
  hint,
  required = false,
  members,
  defaultValue,
  generationName,
  quickAdd,
}: {
  name: string
  label: string
  hint?: string
  required?: boolean
  members: ParticipantOption[]
  defaultValue: string[]
  /** 처음에 이 기수의 멤버부터 보인다. */
  generationName?: string | null | undefined
  /** 한 번에 더할 사람들. 세션 폼은 고른 파트의 전원을 넘긴다. */
  quickAdd?: { label: string; ids: string[] } | undefined
}) {
  const { t } = useAdminI18n()
  const labelId = useId()
  const { 'aria-describedby': describedBy } = useDescription(
    name,
    Boolean(hint)
  )
  const [selected, setSelected] = useState(defaultValue)
  const filters = useMemberFilters(
    members,
    'part',
    members.some(({ memberships }) =>
      memberships.some(({ generation }) => generation === generationName)
    )
      ? (generationName ?? '')
      : ''
  )

  const byId = new Map(members.map((member) => [member.id, member]))
  const chosen = new Set(selected)
  const shown = filters.matches.map(({ id }) => id)
  const allShownSelected =
    shown.length > 0 && shown.every((id) => chosen.has(id))
  // 승인되지 않은 멤버는 후보에 없으므로 파트 전원에서도 뺀다.
  const quickIds = quickAdd?.ids.filter((id) => byId.has(id)) ?? []

  const add = (ids: string[]) =>
    setSelected((current) => [...new Set([...current, ...ids])])
  const remove = (ids: string[]) =>
    setSelected((current) => current.filter((id) => !ids.includes(id)))

  return (
    <div
      id={`field-${name}`}
      role={'group'}
      aria-labelledby={labelId}
      aria-describedby={describedBy}
      className={'col-span-full flex min-w-0 flex-col gap-3'}
    >
      <HiddenValue name={name} value={JSON.stringify(selected)} />
      <div className={'flex flex-col gap-1'}>
        <div className={'flex flex-wrap items-center gap-x-3 gap-y-2'}>
          <p id={labelId} className={'admin-field-label'}>
            {label}
            {required && <RequiredMark />}{' '}
            <span role={'status'} className={'tabular-nums'}>
              {fillTemplate(t('participantCount'), { count: selected.length })}
            </span>
          </p>
          {quickAdd && (
            <button
              type={'button'}
              className={'admin-btn-secondary'}
              disabled={quickIds.every((id) => chosen.has(id))}
              onClick={() => add(quickIds)}
            >
              <PlusIcon aria-hidden={'true'} className={'size-4'} />
              {quickAdd.label}
            </button>
          )}
          {selected.length > 1 && (
            <button
              type={'button'}
              className={'admin-btn-ghost'}
              onClick={() => setSelected([])}
            >
              {t('removeAllParticipants')}
            </button>
          )}
        </div>
        <FieldError name={name} />
        {hint && <Hint name={name}>{hint}</Hint>}
      </div>

      {selected.length > 0 && (
        <ul
          aria-label={t('selectedMembers')}
          className={'flex max-h-48 flex-wrap gap-2 overflow-y-auto p-0.5'}
        >
          {selected.map((id) => {
            const member = byId.get(id)
            const memberName = member
              ? memberDisplayName(member)
              : t('unknownMember')
            return (
              <li key={id} className={'max-w-full'}>
                <button
                  type={'button'}
                  aria-label={`${memberName} ${t('removeMember')}`}
                  className={
                    'admin-btn bg-primary-soft text-primary max-w-full px-3 hover:brightness-95'
                  }
                  onClick={() => remove([id])}
                >
                  <span className={'truncate'}>{memberName}</span>
                  <XMarkIcon
                    aria-hidden={'true'}
                    className={'size-4 shrink-0'}
                  />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div
        // 이름을 찾다가 누른 Enter가 폼을 저장하지 않게 한다.
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement)
            event.preventDefault()
        }}
      >
        <MemberFilterControls filters={filters} describedBy={describedBy} />
      </div>
      <div className={'flex flex-wrap items-center justify-between gap-2'}>
        <p role={'status'} className={'type-caption text-ink-muted'}>
          {shown.length === 0
            ? t('noMatchingMembers')
            : fillTemplate(t('participantResults'), { count: shown.length })}
        </p>
        <button
          type={'button'}
          className={'admin-btn-ghost'}
          disabled={shown.length === 0}
          onClick={() => (allShownSelected ? remove(shown) : add(shown))}
        >
          {allShownSelected ? t('deselectAllFiltered') : t('selectAllFiltered')}
        </button>
      </div>
      {shown.length > 0 && (
        <div
          className={
            'grid max-h-72 grid-cols-1 gap-2 overflow-y-auto p-0.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4'
          }
        >
          {filters.matches.map((member) => {
            const isSelected = chosen.has(member.id)
            const membership =
              findMembership(
                member.memberships,
                filters.generation,
                filters.part
              ) ?? member.memberships[0]
            return (
              <button
                key={member.id}
                type={'button'}
                aria-pressed={isSelected}
                className={cn(
                  'admin-btn min-w-0 shrink justify-between gap-2 border px-3 text-left whitespace-normal',
                  isSelected
                    ? 'border-primary bg-primary-soft text-primary'
                    : 'border-control-border bg-surface text-ink hover:bg-canvas'
                )}
                onClick={() =>
                  isSelected ? remove([member.id]) : add([member.id])
                }
              >
                <span className={'min-w-0'}>
                  <span className={'block break-words'}>
                    {memberDisplayName(member)}
                  </span>
                  <span
                    className={cn(
                      'block text-xs break-words',
                      !isSelected && 'text-ink-muted'
                    )}
                  >
                    {[membership?.generation, membership?.part]
                      .filter(Boolean)
                      .join(' · ') || t('noMembership')}
                  </span>
                </span>
                {isSelected && (
                  <CheckIcon
                    aria-hidden={'true'}
                    className={'size-4 shrink-0'}
                  />
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
