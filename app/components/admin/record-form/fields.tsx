'use client'

/** RecordForm 안에서 쓰는 입력들. 모두 `field-이름` id로 감싸고, 오류를 자기 칸 바로 아래에 보인다. */
import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import { useFieldError } from '@/app/components/admin/record-form/record-form'
import SafeMDX from '@/app/components/safe-mdx'
import { cn } from '@/lib/cn'

const INPUT = 'admin-input aria-invalid:border-danger'

export function FormSection({
  step,
  title,
  children,
}: {
  step: number
  title: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={
        'grid gap-4 p-4 lg:p-6 xl:grid-cols-[10rem_minmax(0,1fr)] xl:gap-8'
      }
    >
      <h2 id={id} className={'type-title text-ink flex items-baseline gap-2'}>
        <span className={'text-ink-muted tabular-nums'}>{step}</span>
        {title}
      </h2>
      <div
        className={
          'grid min-w-0 grid-cols-1 content-start gap-x-4 gap-y-5 md:grid-cols-2'
        }
      >
        {children}
      </div>
    </section>
  )
}

export function RequiredMark() {
  return (
    <span aria-hidden={'true'} className={'text-danger pl-0.5'}>
      *
    </span>
  )
}

export function FieldError({ name }: { name: string }) {
  const error = useFieldError(name)
  return error ? (
    <p
      id={`error-${name}`}
      className={'type-caption text-danger font-semibold'}
    >
      {error}
    </p>
  ) : null
}

/** 입력에 붙일 오류·도움말 연결. */
export function useDescription(name: string, hasHint = false) {
  const invalid = useFieldError(name) !== undefined
  const ids = [invalid && `error-${name}`, hasHint && `hint-${name}`]
  return {
    'aria-invalid': invalid || undefined,
    'aria-describedby': ids.filter(Boolean).join(' ') || undefined,
  }
}

export function Hint({
  name,
  children,
}: {
  name: string
  children: ReactNode
}) {
  return (
    <p id={`hint-${name}`} className={'type-caption text-ink-muted'}>
      {children}
    </p>
  )
}

type TextFieldProps = {
  name: string
  label: string
  required?: boolean
}

export function TextField({
  name,
  label,
  required = false,
  ...input
}: TextFieldProps & Omit<ComponentProps<'input'>, 'name' | 'id'>) {
  const inputId = useId()
  return (
    <div id={`field-${name}`} className={'flex min-w-0 flex-col gap-1'}>
      <label htmlFor={inputId} className={'admin-field-label'}>
        {label}
        {required && <RequiredMark />}
      </label>
      <input
        {...input}
        {...useDescription(name)}
        id={inputId}
        name={name}
        required={required}
        className={INPUT}
      />
      <FieldError name={name} />
    </div>
  )
}

export function TextareaField({
  name,
  label,
  required = false,
  className,
  ...textarea
}: TextFieldProps & Omit<ComponentProps<'textarea'>, 'name' | 'id'>) {
  const inputId = useId()
  return (
    <div id={`field-${name}`} className={'flex min-w-0 flex-col gap-1'}>
      <label htmlFor={inputId} className={'admin-field-label'}>
        {label}
        {required && <RequiredMark />}
      </label>
      <textarea
        {...textarea}
        {...useDescription(name)}
        id={inputId}
        name={name}
        required={required}
        // admin.css의 44px 최소 높이가 유틸리티보다 강해, 높이는 `!`로 준다.
        className={cn(INPUT, 'field-sizing-content resize-y', className)}
      />
      <FieldError name={name} />
    </div>
  )
}

type BodyProps = {
  name: string
  label: string
  placeholder: string
  lang: 'ko' | 'en'
  defaultValue: string
}

/** 마크다운 본문 두 언어. 미리보기는 공개 화면과 같은 SafeMDX로 그려 HTML 제거와 이미지 출처 제한이 같다. */
export function BilingualBodyField({ bodies }: { bodies: BodyProps[] }) {
  const { t } = useAdminI18n()
  const [preview, setPreview] = useState(false)
  const [contents, setContents] = useState(() =>
    bodies.map((body) => body.defaultValue)
  )

  return (
    <>
      <div
        className={
          'col-span-full flex flex-wrap items-center justify-between gap-2'
        }
      >
        <p className={'type-caption text-ink-muted'}>{t('markdownHint')}</p>
        <button
          type={'button'}
          aria-pressed={preview}
          onClick={() => setPreview((shown) => !shown)}
          className={'admin-btn-secondary'}
        >
          {preview ? t('hidePreview') : t('showPreview')}
        </button>
      </div>
      {bodies.map((body, index) => (
        <div key={body.name} className={'flex min-w-0 flex-col gap-3'}>
          <TextareaField
            {...body}
            required
            className={'max-h-[32rem] min-h-60!'}
            onChange={(event) => {
              const { value } = event.target
              setContents((current) =>
                current.map((content, at) => (at === index ? value : content))
              )
            }}
          />
          {preview && (
            <div
              role={'region'}
              aria-label={`${body.label} ${t('preview')}`}
              lang={body.lang}
              className={
                'prose dark:prose-invert border-hairline bg-canvas min-h-24 w-full max-w-none overflow-x-auto rounded-lg border p-4'
              }
            >
              {contents[index]?.trim() ? (
                <SafeMDX source={contents[index]} />
              ) : (
                <p className={'text-ink-muted'}>{t('previewEmpty')}</p>
              )}
            </div>
          )}
        </div>
      ))}
    </>
  )
}

/** 선택지 하나를 고르는 항목. 라디오를 그대로 써서 방향키와 폼 제출이 브라우저 기본대로 동작한다. */
export function ChoiceField({
  name,
  label,
  options,
  defaultValue,
  empty,
  onChoose,
}: {
  name: string
  label: string
  options: { name: string; value: string }[]
  /** 없으면 아무것도 고르지 않은 채 시작한다. */
  defaultValue?: string | undefined
  /** 고를 것이 없을 때 보일 안내. */
  empty?: ReactNode
  onChoose?: (value: string) => void
}) {
  return (
    <fieldset
      id={`field-${name}`}
      {...useDescription(name)}
      className={'col-span-full flex min-w-0 flex-col gap-1'}
    >
      <legend className={'admin-field-label mb-1'}>
        {label}
        <RequiredMark />
      </legend>
      {options.length === 0 ? (
        empty
      ) : (
        <div className={'flex flex-wrap gap-2'}>
          {options.map((option) => (
            <label
              key={option.value}
              className={
                'admin-btn border-control-border bg-surface text-ink hover:bg-canvas has-checked:border-primary has-checked:bg-primary-soft has-checked:text-primary has-focus-visible:outline-primary max-w-full border px-3 whitespace-normal has-focus-visible:outline-2 has-focus-visible:outline-offset-2'
              }
            >
              <input
                type={'radio'}
                name={name}
                value={option.value}
                defaultChecked={option.value === defaultValue}
                onChange={() => onChoose?.(option.value)}
                className={'accent-primary size-4 shrink-0 outline-none'}
              />
              {option.name}
            </label>
          ))}
        </div>
      )}
      <FieldError name={name} />
    </fieldset>
  )
}

/** 켜고 끄는 항목. 켜면 `true`를 보내고 끄면 필드가 빠진다. */
export function CheckField({
  name,
  label,
  hint,
  defaultChecked,
}: {
  name: string
  label: string
  hint: string
  defaultChecked: boolean
}) {
  return (
    <div id={`field-${name}`} className={'flex min-w-0 flex-col'}>
      <label
        className={
          'type-body-sm text-ink flex min-h-11 w-fit cursor-pointer items-center gap-2 font-medium'
        }
      >
        <input
          type={'checkbox'}
          name={name}
          value={'true'}
          defaultChecked={defaultChecked}
          aria-describedby={`hint-${name}`}
          className={
            'accent-primary focus-visible:outline-primary size-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2'
          }
        />
        {label}
      </label>
      <Hint name={name}>{hint}</Hint>
    </div>
  )
}

/** 한국어와 영어를 나란히 두는 한 줄 입력. 저장하려면 둘 다 있어야 한다. */
export function BilingualTextField({
  ko,
  en,
  multiline = false,
}: {
  ko: { name: string; label: string; defaultValue: string }
  en: { name: string; label: string; defaultValue: string }
  multiline?: boolean
}) {
  return (
    <>
      {[
        { ...ko, lang: 'ko' },
        { ...en, lang: 'en' },
      ].map((field) =>
        multiline ? (
          <TextareaField
            key={field.name}
            {...field}
            required
            className={'max-h-60 min-h-24!'}
          />
        ) : (
          <TextField
            key={field.name}
            {...field}
            type={'text'}
            required
            autoComplete={'off'}
          />
        )
      )}
    </>
  )
}
