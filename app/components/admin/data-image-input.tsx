'use client'

/** 선택 즉시 presigned URL로 R2에 올리고, 공개 URL을 숨은 필드에 넣는다. 업로드 중에는 전역 제출 상태를 잠근다. */
import { ReactNode, useRef, useState, useId } from 'react'
import SiteImage from '@/app/components/site-image'
import { useAtom } from 'jotai'
import { uploadSingleImageState } from '@/lib/admin/atoms'
import { uploadSingleImage } from '@/lib/upload-image'
import { readImagePreview } from '@/lib/read-image-preview'
import { useAdminI18n } from '@/app/components/admin/admin-i18n-provider'
import {
  FieldError,
  Hint,
  RequiredMark,
  useDescription,
} from '@/app/components/admin/record-form/fields'
import HiddenValue from '@/app/components/admin/record-form/hidden-value'

export default function DataImageInput({
  children,
  name,
  title,
  baseUrl,
  defaultValue = '',
  required = false,
  hint,
}: {
  children?: ReactNode
  name: string
  title: string
  baseUrl: string
  defaultValue?: string | undefined
  required?: boolean
  hint?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const { 'aria-describedby': describedBy } = useDescription(
    name,
    Boolean(hint)
  )

  const [previewImageUrl, setPreviewImageUrl] = useState(defaultValue)
  const [uploadedImageUrl, setUploadedImageUrl] = useState(defaultValue)
  const [isLoading, setIsLoading] = useAtom(uploadSingleImageState)
  const [hasFailed, setHasFailed] = useState(false)
  const { t } = useAdminI18n()

  const uploadSelectedImage = async () => {
    const fileData = inputRef.current?.files?.[0]
    if (!fileData) return

    const previousImageUrl = uploadedImageUrl

    setIsLoading(true)
    setHasFailed(false)
    try {
      setPreviewImageUrl(await readImagePreview(fileData))
      // 저장된 이미지는 폼 저장이 성공한 뒤 서버 서비스가 정리한다.
      setUploadedImageUrl(await uploadSingleImage(baseUrl, fileData))
    } catch (error) {
      console.error(error)
      // 업로드에 실패했으면 이전 값을 유지한다.

      setPreviewImageUrl(previousImageUrl)
      setHasFailed(true)
    } finally {
      setIsLoading(false)
      // 같은 파일을 다시 선택해도 onChange 가 동작하도록 리셋
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div id={`field-${name}`} className={'flex min-w-0 flex-col gap-2'}>
      <div id={`${id}-title`} className={'admin-field-label'}>
        {title}
        {required && <RequiredMark />}
      </div>
      <input
        type={'file'}
        accept={'image/*'}
        hidden={true}
        ref={inputRef}

        onChange={() => void uploadSelectedImage()}
      />
      <HiddenValue name={name} value={uploadedImageUrl} />
      {previewImageUrl && (
        <SiteImage
          src={previewImageUrl}
          alt={title}
          width={600}
          height={400}
          className={
            'notice-scale-enter border-hairline bg-canvas aspect-3/2 w-full max-w-sm rounded-lg border object-contain'
          }
        />
      )}
      <button
        type={'button'}
        onClick={() => inputRef.current?.click()}
        id={`${id}-choose`}
        data-field-focus
        // 이미지 칸이 둘이라 버튼 이름에 어느 칸인지 함께 읽힌다.
        aria-labelledby={`${id}-title ${id}-choose`}
        aria-describedby={describedBy}
        className={'admin-btn-secondary w-fit'}
        disabled={isLoading}
        aria-busy={isLoading}
      >
        {isLoading ? t('uploading') : children}
      </button>
      {hasFailed && (
        <p role={'alert'} className={'type-caption text-danger font-semibold'}>
          {t('uploadFailed')}
        </p>
      )}
      <FieldError name={name} />
      {hint && <Hint name={name}>{hint}</Hint>}
    </div>
  )
}
