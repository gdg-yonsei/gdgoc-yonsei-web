// 저장하려는 새 이미지 URL이 가리키는 R2 객체를 확인한다.
// 웹 업로드는 브라우저가 R2로 바로 올리므로 발급 때는 선언한 이름·형식·크기만 볼 수 있고, 올라간
// 내용은 아무 바이트나 될 수 있다. URL 모양만 맞으면 저장되던 것을, 저장 시점에 객체가 실제로 있고
// 한도 안이며 허용하는 형식의 이미지인지 확인해 이미지가 아닌 객체나 지어낸 URL이 사이트에
// 실리지 않게 한다. 저장하지 않고 버킷에만 올려 둔 객체는 업로드 기록의 만료 정리(lifecycle.ts)가 지운다.
// 그 정리가 저장 중인 이미지를 지우지 않도록, 여기서 기록의 만료를 미루고 이미 정리에 잡힌 것은 거절한다.
import 'server-only'

import { logger } from '@/lib/server/logger'
import {
  isUploadedImageUrl,
  normalizeR2ImageObjectKey,
} from '@/lib/server/storage/object-key'
import { headImage, readImageHead } from '@/lib/server/storage/r2'
import { fail, ok, type ServiceResult } from '@/lib/server/services/admin/types'
import { detectImageType } from '@/lib/server/uploads/image-signature'
import { holdUploadsForSave } from '@/lib/server/uploads/upload-records'
import {
  MAX_IMAGE_UPLOAD_BYTES,
  type ImageTarget,
} from '@/lib/server/services/admin/images/shared'

export const INVALID_UPLOADED_IMAGE =
  'An uploaded image is missing or is not a valid image. Upload the file again and retry.'

const MISSING = new Set(['NotFound', 'NoSuchKey'])
/** 확인한 이미지를 정리가 건드리지 않는 시간. 확인부터 DB 저장까지 걸리는 시간보다 훨씬 길다. */
const SAVE_HOLD_MS = 24 * 60 * 60 * 1000

// `aws-chunked`는 SDK가 스트림을 보낼 때 쓰는 전송 표시다. 저장소가 객체에 남겨도 내용은 그대로다.
function isEncoded(contentEncoding: string | undefined): boolean {
  return (contentEncoding ?? '')
    .split(',')
    .some((encoding) => !['', 'aws-chunked'].includes(encoding.trim()))
}

/**
 * 객체가 한도 안의 이미지인지. R2를 읽지 못하면 예외를 던진다.
 * 확장자와 실제 형식이 달라도 받는다. 이름만 .jpg인 PNG·WebP는 흔하고 브라우저가 정상으로 그린다.
 */
async function isStoredImage(key: string): Promise<boolean> {
  try {
    const head = await headImage(key)
    const sizeBytes = head.ContentLength ?? 0
    if (sizeBytes < 1 || sizeBytes > MAX_IMAGE_UPLOAD_BYTES) return false
    // 서명하지 않은 헤더로 내려받기 이름이나 인코딩을 붙여 올린 객체는 이미지로 쓰지 않는다.
    if (
      isEncoded(head.ContentEncoding) ||
      (head.ContentDisposition && !/^inline\b/i.test(head.ContentDisposition))
    ) {
      return false
    }
    return detectImageType(await readImageHead(key)) !== null
  } catch (error) {
    if (MISSING.has((error as { name?: string }).name ?? '')) return false
    throw error
  }
}

/**
 * 새로 저장하려는 이미지 값 가운데 우리 업로드 URL인 것의 실제 객체를 확인한다.
 * 이미 그 행에 있던 값과 사이트 정적 이미지는 확인하지 않는다(`findUnacceptableImages`가 값의 모양을 본다).
 * 하나라도 이미지가 아니면 VALIDATION, R2나 업로드 기록을 읽지 못하면 INTERNAL이다(확인하지 못한 채 저장하지 않는다).
 *
 * 객체를 보기 전에 업로드 기록의 만료를 미룬다. 순서를 바꾸면 객체를 본 뒤 정리가 지운 이미지를 저장할 수 있다.
 * 정리에 이미 잡힌 기록의 객체는 곧 지워지므로 없는 이미지로 본다. 기록이 없는 객체는 정리 대상이 아니다.
 */
export async function verifyUploadedImages(
  nextImages: ReadonlyArray<string | null | undefined>,
  previousImages: ReadonlyArray<string | null | undefined>,
  target: ImageTarget
): Promise<ServiceResult<void>> {
  const kept = new Set(previousImages.filter(Boolean))
  const keys = new Set<string>()
  for (const image of nextImages) {
    if (!image || kept.has(image) || !isUploadedImageUrl(image, target)) {
      continue
    }
    const key = normalizeR2ImageObjectKey(image, target)
    if (key) keys.add(key)
  }
  if (keys.size === 0) return ok(undefined)

  try {
    const beingCleanedUp = await holdUploadsForSave(
      [...keys],
      new Date(Date.now() + SAVE_HOLD_MS)
    )
    if (beingCleanedUp.length === 0) {
      const valid = await Promise.all([...keys].map(isStoredImage))
      if (valid.every(Boolean)) return ok(undefined)
    }
  } catch (error) {
    logger.error('admin.images.verify', error, { imageKeyCount: keys.size })
    return fail(
      'INTERNAL',
      'The uploaded images could not be checked. Try again.'
    )
  }
  return fail('VALIDATION', INVALID_UPLOADED_IMAGE, {
    [target === 'users' ? 'profileImage' : 'mainImage']: [
      INVALID_UPLOADED_IMAGE,
    ],
  })
}
