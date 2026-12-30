'use client'

import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import SubmitButton from '@/app/components/admin/submit-button'
import type { RecordNote } from '@/lib/admin/record-form-rules'
import { cn } from '@/lib/cn'
import { fillTemplate } from '@/lib/format/text'

/** 막대가 본문을 가리지 않도록 이름은 여기까지만 보이고 나머지는 개수로 줄인다. */
const MAX_NAMES = 4

const LINK =
  'text-primary focus-visible:outline-primary cursor-pointer rounded-xs font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2'

export default function SaveBar({
  error,
  fields,
  ready,
  notes,
  onJump,
}: {
  error: string
  /** 빠졌거나 고쳐야 하는 필드. 화면 순서다. */
  fields: { name: string; label: string }[]
  /** 폼 값을 한 번 읽은 뒤부터 참이다. 그 전에는 빠진 항목이 없다고 말하지 않는다. */
  ready: boolean
  notes: RecordNote[]
  onJump: (name: string) => void
}) {
  const { t } = useAdminI18n()
  const shown = fields.slice(0, MAX_NAMES)
  const hidden = fields.length - shown.length

  return (
    <div
      className={
        'border-hairline bg-surface shadow-elevated sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 mt-4 -mb-4 flex items-center gap-3 rounded-t-xl border border-b-0 p-3 lg:bottom-0 lg:-mb-6 lg:px-6'
      }
    >
      <div
        className={
          'type-body-sm text-ink-secondary flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1'
        }
      >
        {error && (
          <p role={'alert'} className={'text-danger font-semibold'}>
            {error}
          </p>
        )}
        {ready && fields.length === 0 && (
          <p className={'flex items-center gap-1.5'}>
            <CheckCircleIcon
              aria-hidden={'true'}
              className={'text-success size-5 shrink-0'}
            />
            {t('saveBarReady')}
          </p>
        )}
        {fields.length > 0 && (
          <p>
            <span className={'text-ink font-semibold'}>
              {fillTemplate(t('saveBarRemaining'), { count: fields.length })}
            </span>{' '}
            {shown.map((field, index) => (
              <span key={field.name}>
                {index > 0 && ', '}
                <a
                  href={`#field-${field.name}`}
                  className={LINK}
                  onClick={(event) => {
                    event.preventDefault()
                    onJump(field.name)
                  }}
                >
                  {field.label}
                </a>
              </span>
            ))}
            {hidden > 0 &&
              ` ${fillTemplate(t('saveBarMore'), { count: hidden })}`}
          </p>
        )}
        <div aria-live={'polite'} className={'flex flex-col gap-1'}>
          {notes.map((note) => {
            const Icon =
              note.tone === 'warning'
                ? ExclamationTriangleIcon
                : InformationCircleIcon
            const text = fillTemplate(t(note.key), note.values ?? {})
            const { field } = note
            return (
              <p
                key={note.key}
                className={cn(
                  'flex items-start gap-1.5',
                  note.tone === 'warning' && 'text-warning'
                )}
              >
                <Icon
                  aria-hidden={'true'}
                  className={'mt-px size-[1.125rem] shrink-0'}
                />
                <span>
                  {text}
                  {field && (
                    <>
                      {' '}
                      <a
                        href={`#field-${field}`}
                        className={LINK}
                        onClick={(event) => {
                          event.preventDefault()
                          onJump(field)
                        }}
                      >
                        {t('saveBarGoTo')}
                      </a>
                    </>
                  )}
                </span>
              </p>
            )
          })}
        </div>
      </div>
      <SubmitButton className={'sm:min-w-28'}>{t('save')}</SubmitButton>
    </div>
  )
}
