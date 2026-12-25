// 직접 업로드는 크기·형식을 서명하고 완료 시 매직 바이트로 검증한다. 파일은 서버를 거치지 않는다.
import 'server-only'

import { METADATA_STRIPPED_MIME_TYPES } from '@/lib/image-metadata'
import { logger } from '@/lib/server/logger'
import {
  getSafeImageExtension,
  normalizeR2ImageObjectKey,
  publicImageUrl,
} from '@/lib/server/storage/object-key'
import {
  PRESIGNED_UPLOAD_TTL_SECONDS,
  headImage,
  presignSizedImageUpload,
  readImageHead,
  stripStoredImageMetadata,
} from '@/lib/server/storage/r2'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import {
  IMAGE_TYPE_MIME,
  detectImageType,
} from '@/lib/server/uploads/image-signature'
import {
  UPLOAD_TOKEN_TTL_SECONDS,
  issueUploadToken,
  verifyUploadToken,
} from '@/lib/server/uploads/upload-token'
import {
  TRANSFERS_BUSY,
  acquireTransferSlot,
} from '@/lib/server/uploads/transfer-slots'
import { markUploadCompleted } from '@/lib/server/uploads/upload-records'
import {
  IMAGE_TARGETS,
  MAX_IMAGE_UPLOAD_BYTES,
  TYPE_BY_EXTENSION,
  authorizeTarget,
  newObjectKey,
  type ImageTarget,
  type UploadedImage,
} from '@/lib/server/services/admin/images/shared'
import {
  beginUpload,
  rejectUpload,
} from '@/lib/server/services/admin/images/lifecycle'

export async function createImageUpload(
  actor: Actor,
  input: {
    target: ImageTarget
    fileName: string
    mimeType: string
    sizeBytes: number
  }
): Promise<ServiceResult<unknown>> {
  const authorization = authorizeTarget(actor, input.target)
  if (!authorization.ok) return authorization

  const extension = getSafeImageExtension(input.fileName)
  const type = extension ? TYPE_BY_EXTENSION.get(extension) : undefined
  if (!type) {
    return fail(
      'VALIDATION',
      'Only jpg, jpeg, png, webp, gif and avif images can be uploaded.'
    )
  }
  if (input.mimeType !== IMAGE_TYPE_MIME[type]) {
    return fail(
      'VALIDATION',
      `mimeType must be ${IMAGE_TYPE_MIME[type]} for a .${extension} file.`
    )
  }
  if (
    !Number.isInteger(input.sizeBytes) ||
    input.sizeBytes < 1 ||
    input.sizeBytes > MAX_IMAGE_UPLOAD_BYTES
  ) {
    return fail(
      'VALIDATION',
      `sizeBytes must be between 1 and ${MAX_IMAGE_UPLOAD_BYTES} (200MB).`
    )
  }

  const objectKey = newObjectKey(input.target, type)
  const started = await beginUpload(actor, {
    kind: 'presigned',
    objectKey,
    sizeBytes: input.sizeBytes,
    ttlMs: UPLOAD_TOKEN_TTL_SECONDS * 1000,
  })
  if (!started.ok) return started

  const uploadUrl = await presignSizedImageUpload(
    objectKey,
    input.mimeType,
    input.sizeBytes
  )

  return ok({
    uploadUrl,
    objectKey,
    uploadToken: issueUploadToken(objectKey, actor.userId),
    method: 'PUT',
    headers: {
      'Content-Type': input.mimeType,
      'Content-Length': String(input.sizeBytes),
    },
    expiresInSeconds: PRESIGNED_UPLOAD_TTL_SECONDS,
    curlExample: `curl -X PUT -H 'Content-Type: ${input.mimeType}' --data-binary @'${input.fileName.replaceAll("'", '')}' '${uploadUrl}'`,
    next: 'After the upload succeeds, call complete_image_upload with objectKey and uploadToken.',
  })
}

/**
 * 직접 업로드 2단계: 올라온 객체가 한도 안의 진짜 이미지인지 확인하고 URL 을 돌려준다.
 * JPEG·PNG·WebP는 EXIF 같은 메타데이터를 뺀 내용으로 다시 쓴 뒤에 URL 을 준다.
 */
export async function completeImageUpload(
  actor: Actor,
  input: { objectKey: string; uploadToken: string }
): Promise<ServiceResult<UploadedImage>> {
  const prefix = input.objectKey.split('/')[0] as ImageTarget
  // 이 흐름이 발급한 키만 확인·삭제한다. 사이트에 이미 있는 이미지 키를 넘겨
  // 검증 실패로 지우게 만들 수 없도록 발급 토큰으로 묶는다.
  if (
    !IMAGE_TARGETS.includes(prefix) ||
    !verifyUploadToken(input.uploadToken, input.objectKey, actor.userId)
  ) {
    return fail(
      'VALIDATION',
      'objectKey and uploadToken must come from your own create_image_upload call (valid for one hour).'
    )
  }

  const authorization = authorizeTarget(actor, prefix)
  if (!authorization.ok) return authorization

  const key = normalizeR2ImageObjectKey(input.objectKey, prefix)
  const extension = key?.split('.').pop()
  const expectedType = extension ? TYPE_BY_EXTENSION.get(extension) : undefined
  if (!key || !expectedType) {
    return fail('VALIDATION', 'objectKey must come from create_image_upload.')
  }

  let sizeBytes: number
  try {
    const head = await headImage(key)
    sizeBytes = head.ContentLength ?? 0
  } catch (error) {
    if ((error as { name?: string }).name === 'NotFound') {
      return fail('NOT_FOUND', 'Nothing was uploaded for this objectKey yet.')
    }
    logger.error('mcp.images.complete.head', error, { key })
    return fail('INTERNAL', 'Could not read the uploaded object.')
  }

  if (sizeBytes < 1 || sizeBytes > MAX_IMAGE_UPLOAD_BYTES) {
    await rejectUpload({ objectKey: key }, key)
    return fail(
      'VALIDATION',
      'The uploaded file is empty or larger than 200MB.'
    )
  }

  const detected = detectImageType(await readImageHead(key))
  if (detected !== expectedType) {
    await rejectUpload({ objectKey: key }, key)
    return fail(
      'VALIDATION',
      'The uploaded file is not a valid image of the declared type. It was deleted.'
    )
  }

  // 다시 쓰기는 객체를 서버로 읽어 와 올리므로 동시 전송 수 제한을 함께 쓴다.
  // 자리가 없으면 기록을 건드리지 않고 돌려보내 같은 토큰으로 다시 시도할 수 있게 한다.
  const contentType = IMAGE_TYPE_MIME[detected]
  const rewrite = METADATA_STRIPPED_MIME_TYPES.has(contentType)
  const release = rewrite ? acquireTransferSlot(actor.userId) : null
  if (rewrite && !release) return fail('RATE_LIMITED', TRANSFERS_BUSY)

  try {
    // 만료돼 정리 작업이 가져간 업로드는 곧 지워지므로 URL 을 주지 않는다.
    // 완료 표시를 먼저 해, 이미 완료한 업로드로 다시 쓰기를 되풀이시킬 수 없게 한다.
    if (!(await markUploadCompleted(key))) {
      return fail(
        'NOT_FOUND',
        'This upload expired and is being cleaned up. Start a new upload.'
      )
    }

    if (rewrite) {
      try {
        const stored = await stripStoredImageMetadata(
          key,
          contentType,
          MAX_IMAGE_UPLOAD_BYTES
        )
        // 확인한 뒤에 같은 URL로 다른 파일을 다시 올렸을 수 있다. 실제로 읽은 내용을 다시 본다.
        if (detectImageType(stored.head) !== expectedType) {
          throw new Error('The object changed while it was being completed.')
        }
        sizeBytes = stored.sizeBytes
      } catch (error) {
        // 메타데이터가 남은 원본을 공개 주소에 두지 않는다.
        logger.error('mcp.images.complete.strip', error, { key })
        await rejectUpload({ objectKey: key }, key)
        return fail(
          'INTERNAL',
          'The uploaded image could not be processed and was deleted. Start a new upload.'
        )
      }
    }
  } finally {
    release?.()
  }

  return ok({
    url: publicImageUrl(key),
    objectKey: key,
    sizeBytes,
    contentType,
  })
}
