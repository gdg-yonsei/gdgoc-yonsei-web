// 저장하려는 새 이미지 URL이 가리키는 R2 객체를 확인하고, 발급된 적 없는 새 키로 복사한다.
// 웹 업로드는 브라우저가 R2로 바로 올리므로 발급 때는 선언한 이름·형식·크기만 볼 수 있고, 올라간
// 내용은 아무 바이트나 될 수 있다. 그래서 저장 시점에 객체가 실제로 있고 한도 안이며 허용하는 형식의
// 이미지인지 확인한다. 그런데 발급한 PUT URL은 15분 동안 살아 있어, 확인한 뒤에도 같은 키에 다른 파일을
// 올릴 수 있다. 확인한 내용(ETag)을 업로드 URL이 없는 새 키로 복사해 그 주소를 저장하면, 저장된 이미지는
// 원래 URL로 더는 바꿀 수 없다. 원본과 저장되지 않은 복사본은 업로드 기록의 만료 정리(lifecycle.ts)가 지운다.
// 그 정리가 저장 중인 이미지를 지우지 않도록, 여기서 기록의 만료를 미루고 이미 정리에 잡힌 것은 거절한다.
import 'server-only'

import { logger } from '@/lib/server/logger'
import {
  isUploadedImageUrl,
  normalizeR2ImageObjectKey,
  publicImageUrl,
} from '@/lib/server/storage/object-key'
import {
  copyImage,
  headImage,
  isPreconditionFailed,
  readImageHead,
} from '@/lib/server/storage/r2'
import { createRateLimiter } from '@/lib/server/rate-limit'
import { fail, ok, type ServiceResult } from '@/lib/server/services/admin/types'
import {
  IMAGE_TYPE_EXTENSIONS,
  IMAGE_TYPE_MIME,
  detectImageType,
  type DetectedImageType,
} from '@/lib/server/uploads/image-signature'
import {
  holdUploadsForSave,
  recordImageCopies,
} from '@/lib/server/uploads/upload-records'
import {
  MAX_IMAGE_UPLOAD_BYTES,
  type ImageTarget,
  type StoredImages,
} from '@/lib/server/services/admin/images/shared'

export const INVALID_UPLOADED_IMAGE =
  'An uploaded image is missing or is not a valid image. Upload the file again and retry.'

const MISSING = new Set(['NotFound', 'NoSuchKey'])
const HOUR_MS = 60 * 60 * 1000
/** 확인한 원본을 정리가 건드리지 않는 시간. 이 동안 남아 있어 열어 둔 폼을 다시 저장할 수 있다. */
const SAVE_HOLD_MS = 24 * HOUR_MS
/** 복사본을 정리가 건드리지 않는 시간. 복사부터 DB 저장까지 걸리는 몇 초보다 훨씬 길다. */
const COPY_HOLD_MS = HOUR_MS
/**
 * 원본 하나를 한 시간에 복사할 수 있는 횟수. 복사본은 업로드 한도에 세지 않으므로, 실패하는 저장을
 * 되풀이해 버킷을 채우지 못하게 원본마다 묶는다(원본의 수와 크기는 업로드 한도가 묶는다).
 */
export const COPIES_PER_HOUR = 20
const copyLimiter = createRateLimiter('image-copies', {
  limit: COPIES_PER_HOUR,
  windowMs: HOUR_MS,
})
/** 한 번에 확인·복사하는 이미지 수. 사진이 많은 저장 한 번이 R2 요청 수십 개를 동시에 보내지 않게 한다. */
const COPY_CONCURRENCY = 4

// `aws-chunked`는 SDK가 스트림을 보낼 때 쓰는 전송 표시다. 저장소가 객체에 남겨도 내용은 그대로다.
function isEncoded(contentEncoding: string | undefined): boolean {
  return (contentEncoding ?? '')
    .split(',')
    .some((encoding) => !['', 'aws-chunked'].includes(encoding.trim()))
}

const isMissing = (error: unknown) =>
  MISSING.has((error as { name?: string }).name ?? '')

/**
 * 객체가 한도 안의 이미지이면 형식과 확인한 내용의 ETag를 돌려준다. 이미지가 아니거나 없으면 null,
 * R2를 읽지 못하면 예외다. 헤더를 본 뒤 내용이 바뀌었으면(ETag가 다르면) 이미지가 아닌 것으로 본다.
 * 확장자와 실제 형식이 달라도 받는다. 이름만 .jpg인 PNG·WebP는 흔하고 브라우저가 정상으로 그린다.
 */
async function inspectStoredImage(
  key: string
): Promise<{ type: DetectedImageType; etag: string } | null> {
  try {
    const head = await headImage(key)
    const sizeBytes = head.ContentLength ?? 0
    if (sizeBytes < 1 || sizeBytes > MAX_IMAGE_UPLOAD_BYTES) return null
    // 서명하지 않은 헤더로 내려받기 이름이나 인코딩을 붙여 올린 객체는 이미지로 쓰지 않는다.
    if (
      isEncoded(head.ContentEncoding) ||
      (head.ContentDisposition && !/^inline\b/i.test(head.ContentDisposition))
    ) {
      return null
    }
    if (!head.ETag) throw new Error('The stored object has no ETag.')
    const type = detectImageType(await readImageHead(key, head.ETag))
    return type ? { type, etag: head.ETag } : null
  } catch (error) {
    if (isMissing(error) || isPreconditionFailed(error)) return null
    throw error
  }
}

/** 객체가 한도 안의 이미지인지. R2를 읽지 못하면 예외를 던진다. */
export async function isStoredImage(key: string): Promise<boolean> {
  return (await inspectStoredImage(key)) !== null
}

type Copy = {
  sourceKey: string
  key: string
  type: DetectedImageType
  etag: string
}

/**
 * 확인한 내용 그대로일 때만 새 키로 복사한다. 확인한 뒤에 원본이 바뀌었으면 false다.
 * 복사본의 키는 발급된 적이 없어 더는 바뀌지 않으므로, 복사된 내용을 한 번 더 보고 끝낸다.
 */
async function copyVerifiedImage(copy: Copy): Promise<boolean> {
  try {
    await copyImage(copy.sourceKey, copy.key, {
      etag: copy.etag,
      contentType: IMAGE_TYPE_MIME[copy.type],
    })
  } catch (error) {
    if (isMissing(error) || isPreconditionFailed(error)) return false
    throw error
  }
  return detectImageType(await readImageHead(copy.key)) === copy.type
}

/** R2 요청을 한꺼번에 몰아 보내지 않게 몇 개씩 나눠 돌린다. */
export async function inGroups<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = []
  for (let at = 0; at < items.length; at += COPY_CONCURRENCY) {
    results.push(
      ...(await Promise.all(items.slice(at, at + COPY_CONCURRENCY).map(run)))
    )
  }
  return results
}

/**
 * 새로 저장하려는 이미지 값 가운데 우리 업로드 URL인 것의 실제 객체를 확인하고, 발급된 적 없는 새 키
 * (`같은 폴더/새 UUID.확인한 형식의 확장자`)로 복사한다. 돌려준 표의 URL을 DB에 저장해야 한다(`storedImage`).
 * 이미 그 행에 있던 값과 사이트 정적 이미지는 확인도 복사도 하지 않는다(`findUnacceptableImages`가 값의 모양을 본다).
 * 하나라도 이미지가 아니거나 확인한 뒤에 내용이 바뀌었으면 VALIDATION, R2나 업로드 기록을 읽지 못하면
 * INTERNAL이다(확인하지 못한 채 저장하지 않는다). 모든 원본을 확인한 뒤에 복사를 시작한다.
 *
 * 객체를 보기 전에 업로드 기록의 만료를 미룬다. 순서를 바꾸면 객체를 본 뒤 정리가 지운 이미지를 저장할 수 있다.
 * 정리에 이미 잡힌 기록의 객체는 곧 지워지므로 없는 이미지로 본다. 기록이 없는 객체는 정리 대상이 아니다.
 * 복사본은 복사하기 전에 기록한다. DB 저장이 실패해 쓰이지 않게 된 복사본을 만료 정리가 지운다.
 */
export async function verifyUploadedImages(
  nextImages: ReadonlyArray<string | null | undefined>,
  previousImages: ReadonlyArray<string | null | undefined>,
  target: ImageTarget
): Promise<ServiceResult<StoredImages>> {
  const kept = new Set(previousImages.filter(Boolean))
  // 같은 URL(대표 이미지와 본문 이미지가 같은 경우)은 한 번만 복사한다.
  const sources = new Map<string, string>()
  for (const image of nextImages) {
    if (!image || kept.has(image) || !isUploadedImageUrl(image, target)) {
      continue
    }
    const key = normalizeR2ImageObjectKey(image, target)
    if (key) sources.set(image, key)
  }
  if (sources.size === 0) return ok(new Map())

  const keys = [...sources.values()]
  const allowed = await Promise.all(
    keys.map((key) => copyLimiter.consume(key, 1))
  )
  if (!allowed.every(Boolean)) {
    return fail(
      'RATE_LIMITED',
      'These images were saved too many times. Try again in an hour or upload them again.'
    )
  }
  try {
    const beingCleanedUp = await holdUploadsForSave(
      keys,
      new Date(Date.now() + SAVE_HOLD_MS)
    )
    const inspected =
      beingCleanedUp.length === 0
        ? await inGroups(keys, inspectStoredImage)
        : []
    const copies = inspected.flatMap((image, index): Copy[] => {
      const sourceKey = keys[index]!
      // `users/{memberId}/…`처럼 접두사 뒤에 폴더가 있으면 그대로 둔다.
      const folder = sourceKey.slice(0, sourceKey.lastIndexOf('/'))
      return image
        ? [
            {
              ...image,
              sourceKey,
              key: `${folder}/${crypto.randomUUID()}.${IMAGE_TYPE_EXTENSIONS[image.type][0]}`,
            },
          ]
        : []
    })
    if (copies.length === keys.length) {
      await recordImageCopies(
        copies.map((copy) => copy.key),
        new Date(Date.now() + COPY_HOLD_MS)
      )
      if ((await inGroups(copies, copyVerifiedImage)).every(Boolean)) {
        // copies는 sources와 같은 순서다.
        return ok(
          new Map(
            [...sources.keys()].map((image, index) => [
              image,
              publicImageUrl(copies[index]!.key),
            ])
          )
        )
      }
    }
  } catch (error) {
    logger.error('admin.images.verify', error, { imageKeyCount: keys.length })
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
