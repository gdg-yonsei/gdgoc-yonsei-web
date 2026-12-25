// URL 이미지는 서버에서 R2로 스트리밍한다. 내려받기의 SSRF 검사는 uploads/remote-fetch.ts가 맡는다.
import 'server-only'

import { logger } from '@/lib/server/logger'
import { publicImageUrl } from '@/lib/server/storage/object-key'
import { streamImageToR2 } from '@/lib/server/storage/r2'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { detectImageType } from '@/lib/server/uploads/image-signature'
import {
  UploadError,
  fetchPublicImage,
} from '@/lib/server/uploads/remote-fetch'
import {
  TRANSFERS_BUSY,
  acquireTransferSlot,
} from '@/lib/server/uploads/transfer-slots'
import {
  assignUploadKey,
  markUploadCompleted,
} from '@/lib/server/uploads/upload-records'
import {
  MAX_IMAGE_UPLOAD_BYTES,
  TYPE_BY_MIME,
  authorizeTarget,
  newObjectKey,
  type ImageTarget,
  type UploadedImage,
} from '@/lib/server/services/admin/images/shared'
import {
  beginUpload,
  rejectUpload,
} from '@/lib/server/services/admin/images/lifecycle'

/** URL 가져오기 기록의 만료. 전체 전송 한도(10분)보다 조금 길게. */
const IMPORT_RECORD_TTL_MS = 15 * 60 * 1000

// 이름을 찾지 못함, 내부 주소로 차단됨, 연결 실패를 구분해 답하면 서버의 DNS로 내부 호스트 이름을
// 알아낼 수 있다. 응답을 받기 전의 실패는 모두 이 문구로 답하고 사유는 서버 로그에만 남긴다.
const DOWNLOAD_FAILED =
  'The image could not be downloaded from this URL. Use a public https URL that returns the image directly.'

/** 로그용 URL. 서명 URL의 쿼리에는 비밀값이 있을 수 있어 origin과 경로만 남긴다. */
function withoutQuery(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    return `${url.origin}${url.pathname}`
  } catch {
    return '(invalid URL)'
  }
}

export async function importImageFromUrl(
  actor: Actor,
  input: { target: ImageTarget; url: string }
): Promise<ServiceResult<UploadedImage>> {
  const authorization = authorizeTarget(actor, input.target)
  if (!authorization.ok) return authorization

  // 시간당 한도만으로는 한 요청에 담긴 수십 개가 동시에 실행되는 것을 막지 못한다.
  const release = acquireTransferSlot(actor.userId)
  if (!release) return fail('RATE_LIMITED', TRANSFERS_BUSY)
  try {
    return await runImport(actor, input)
  } finally {
    release()
  }
}

async function runImport(
  actor: Actor,
  input: { target: ImageTarget; url: string }
): Promise<ServiceResult<UploadedImage>> {
  // 받기 전에 예약한다: 실패한 가져오기도 한도에 포함돼야 한다.
  const started = await beginUpload(actor, {
    kind: 'import',
    objectKey: null,
    // 크기는 받은 뒤에 안다. 완료할 때 실제 크기를 적는다.
    sizeBytes: null,
    ttlMs: IMPORT_RECORD_TTL_MS,
  })
  if (!started.ok) return started
  const uploadId = started.data

  let remote: Awaited<ReturnType<typeof fetchPublicImage>>
  try {
    remote = await fetchPublicImage(input.url, {
      maxBytes: MAX_IMAGE_UPLOAD_BYTES,
    })
  } catch (error) {
    await rejectUpload({ id: uploadId })
    const url = withoutQuery(input.url)
    if (!(error instanceof UploadError)) {
      logger.error('mcp.images.import.fetch', error, { url })
      return fail('INTERNAL', 'The image could not be downloaded.')
    }
    if (error.code === 'NOT_IMAGE' || error.code === 'TOO_LARGE') {
      return fail('VALIDATION', error.message)
    }
    logger.warn('mcp.images.import.fetch', error.message, {
      code: error.code,
      url,
    })
    return fail('VALIDATION', DOWNLOAD_FAILED)
  }

  // 여기부터 응답 본문은 이 함수의 책임이다. 스트리밍에 넘기지 못하고 끝나면 닫는다.
  let bodyHandedOff = false
  try {
    const type = TYPE_BY_MIME.get(remote.contentType)
    if (!type) {
      await rejectUpload({ id: uploadId })
      return fail(
        'VALIDATION',
        'Only jpg, png, webp, gif and avif images can be imported.'
      )
    }

    const key = newObjectKey(input.target, type)
    try {
      await assignUploadKey(uploadId, key)
    } catch (error) {
      logger.error('mcp.images.import.record', error, { uploadId })
      await rejectUpload({ id: uploadId })
      return fail('INTERNAL', 'The image could not be stored.')
    }

    let stored: Awaited<ReturnType<typeof streamImageToR2>>
    try {
      bodyHandedOff = true
      stored = await streamImageToR2(
        key,
        remote.body,
        remote.contentType,
        MAX_IMAGE_UPLOAD_BYTES
      )
    } catch (error) {
      await rejectUpload({ id: uploadId }, key)
      if (error instanceof Error && error.message === 'TOO_LARGE') {
        return fail('VALIDATION', 'The image exceeds the 200MB limit.')
      }
      logger.error('mcp.images.import.store', error, { key })
      return fail('INTERNAL', 'The image could not be stored.')
    }

    if (detectImageType(stored.head) !== type) {
      await rejectUpload({ id: uploadId }, key)
      return fail(
        'VALIDATION',
        'The downloaded file is not a valid image of its declared type.'
      )
    }

    if (!(await markUploadCompleted(key, stored.sizeBytes))) {
      return fail(
        'NOT_FOUND',
        'This import took too long and is being cleaned up. Try again.'
      )
    }
    return ok({
      url: publicImageUrl(key),
      objectKey: key,
      sizeBytes: stored.sizeBytes,
      contentType: remote.contentType,
    })
  } finally {
    if (!bodyHandedOff) {
      await remote.body.cancel().catch(() => undefined)
    }
  }
}
