'use client'

import { useRef, useState } from 'react'
import { IMAGE_UPLOAD_MESSAGES } from '@/app/(admin)/auth/image-upload/messages'
import type { Locale } from '@/lib/i18n'
import type { ImageTarget } from '@/lib/server/services/admin/images/shared'
import {
  ImageUploadError,
  uploadProfileImage,
  uploadSingleImage,
} from '@/lib/upload-image'

// `image/*`로 두면 iPhone이 서버가 받지 않는 HEIC 원본을 그대로 넘길 수 있다.
const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/avif'

type FailureReason = 'file' | 'limit' | 'refused'
type Failure = { files: File[]; reason: FailureReason }

function failureReason(error: unknown): FailureReason {
  const status = error instanceof ImageUploadError ? error.status : undefined
  if (status === 429) return 'limit'
  return status === 401 || status === 403 ? 'refused' : 'file'
}

/**
 * 한 장씩 올린다. 도구는 올라간 파일을 모두 돌려주므로, 일부가 실패하면 실패한 것만 다시 올려야
 * 같은 사진이 두 번 들어가지 않는다.
 */
export default function UploadForm({
  locale,
  target,
  userId,
}: {
  locale: Locale
  target: ImageTarget
  userId: string
}) {
  const t = IMAGE_UPLOAD_MESSAGES[locale]
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{
    current: number
    total: number
  } | null>(null)
  const [uploadedCount, setUploadedCount] = useState(0)
  const [failure, setFailure] = useState<Failure | null>(null)
  const formRef = useRef<HTMLDivElement>(null)

  /** `waiting`은 다시 올리지 않고 남겨 둔 실패다. 다른 파일을 올려도 사라지지 않게 이어서 보여 준다. */
  const upload = async (files: File[], waiting: Failure | null = null) => {
    if (files.length === 0) return
    // 누른 버튼이 사라지거나 꺼져도 키보드 위치를 잃지 않게 한다.
    formRef.current?.focus()
    setFailure(waiting)
    const failed: File[] = []
    let reason: FailureReason = 'file'
    for (const [index, file] of files.entries()) {
      // 한도나 권한으로 거절되면 나머지도 같다.
      if (reason !== 'file') {
        failed.push(file)
        continue
      }
      setProgress({ current: index + 1, total: files.length })
      try {
        if (target === 'users') await uploadProfileImage(userId, file)
        else await uploadSingleImage(`/api/admin/${target}/main-image`, file)
        setUploadedCount((count) => count + 1)
      } catch (error) {
        console.error(error)
        failed.push(file)
        reason = failureReason(error)
      }
    }
    setProgress(null)
    if (failed.length > 0) {
      setFailure({ files: [...(waiting?.files ?? []), ...failed], reason })
    }
  }

  const isUploading = progress !== null
  return (
    <div
      ref={formRef}
      tabIndex={-1}
      className={'flex flex-col gap-4 outline-none'}
    >
      <input
        ref={inputRef}
        type={'file'}
        accept={ACCEPT}
        multiple={target !== 'users'}
        aria-label={t.choose}
        hidden={true}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          // 같은 파일을 다시 골라도 onChange가 동작하도록 비운다.
          event.target.value = ''
          void upload(files, failure)
        }}
      />
      <p role={'status'} className={'type-body text-ink empty:hidden'}>
        {progress
          ? t.uploading(progress.current, progress.total)
          : uploadedCount > 0 && t.done(uploadedCount)}
      </p>
      {failure && (
        <p role={'alert'} className={'type-body-sm text-danger'}>
          {t.failed[failure.reason](failure.files.length)}
        </p>
      )}
      <div className={'flex flex-wrap gap-2'}>
        {failure && (
          <button
            type={'button'}
            className={'admin-btn-primary'}
            disabled={isUploading}
            onClick={() => void upload(failure.files)}
          >
            {t.retry(failure.files.length)}
          </button>
        )}
        <button
          type={'button'}
          className={failure ? 'admin-btn-secondary' : 'admin-btn-primary'}
          disabled={isUploading}
          aria-busy={isUploading}
          onClick={() => inputRef.current?.click()}
        >
          {uploadedCount > 0 ? t.chooseMore : t.choose}
        </button>
        {failure && (
          <button
            type={'button'}
            className={'admin-btn-ghost'}
            disabled={isUploading}
            onClick={() => {
              formRef.current?.focus()
              setFailure(null)
            }}
          >
            {t.skip(failure.files.length)}
          </button>
        )}
      </div>
    </div>
  )
}
