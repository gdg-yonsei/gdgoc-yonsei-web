// 크론 대신 업로드 시작 때(응답 뒤) 만료 기록을 조금씩 치운다. DB 상태 변경은 uploads/upload-records.ts에 둔다.
import 'server-only'

import { runAfterResponse } from '@/lib/server/after-response'
import { logger } from '@/lib/server/logger'
import { findReferencedImageKeysOrThrow } from '@/lib/server/storage/image-references'
import {
  PRESIGNED_UPLOAD_TTL_SECONDS,
  deleteImage,
} from '@/lib/server/storage/r2'
import { mayRemoveImages } from '@/lib/server/storage/removal-gate'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import {
  claimExpiredUploads,
  expireUploadNow,
  finishUploadCleanup,
  markUploadRejected,
  pruneSettledUploads,
  reserveUploads,
  type UploadKind,
} from '@/lib/server/uploads/upload-records'
import { isStoredImage } from '@/lib/server/services/admin/images/verify'

/** 사용자당 한 시간에 시작할 수 있는 업로드(직접 업로드 + URL 가져오기) 수. */
export const UPLOADS_PER_HOUR = 100
/**
 * 사용자당 24시간에 올릴 수 있는 합계(웹 + MCP, 거절된 업로드 포함). 개수 한도만으로는 200MB짜리를
 * 한도까지 올려 버킷을 채울 수 있다. 최대 크기 이미지 51장 분량이다.
 */
export const UPLOAD_BYTES_PER_DAY = 10 * 1024 ** 3
/** 한 번에 치우는 만료된 업로드 수. */
const CLEANUP_BATCH = 20
/** 정리 임대 시간. 이 안에 R2 삭제가 끝나지 않으면 다음 정리가 다시 시도한다. */
const CLEANUP_LEASE_MS = 10 * 60 * 1000
/** 기록을 남겨 두는 기간. MCP로 완료한 업로드는 이 기간이 지나면 쓰이는지 확인하고 닫는다. */
const SETTLED_RETENTION_MS = 2 * 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/**
 * 실패·거절도 포함해 개수(시간당)·용량(24시간) 한도를 원자적으로 예약하고, 응답 뒤에 만료된 업로드를
 * 조금씩 치운다. 웹 업로드와 MCP 업로드가 함께 쓴다. uploads를 모두 예약하지 못하면 하나도 예약하지 않는다.
 */
export async function beginUploads(
  actor: Pick<Actor, 'userId'>,
  request: {
    kind: UploadKind
    uploads: readonly { objectKey: string | null; sizeBytes: number | null }[]
    ttlMs: number
    hourlyLimit: number
  }
): Promise<ServiceResult<string[]>> {
  const now = new Date()
  const reserved = await reserveUploads({
    userId: actor.userId,
    kind: request.kind,
    uploads: request.uploads,
    expiresAt: new Date(now.getTime() + request.ttlMs),
    limit: request.hourlyLimit,
    windowStart: new Date(now.getTime() - HOUR_MS),
    byteLimit: UPLOAD_BYTES_PER_DAY,
    byteWindowStart: new Date(now.getTime() - 24 * HOUR_MS),
  })
  if ('exceeded' in reserved) {
    return fail(
      'RATE_LIMITED',
      reserved.exceeded === 'bytes'
        ? 'Upload limit reached (10GB per 24 hours). Try again later.'
        : `Upload limit reached (${request.hourlyLimit} per hour). Try again later.`
    )
  }

  runAfterResponse('mcp.images.cleanup', async () => {
    await cleanUpAbandonedUploads(new Date())
  })
  return ok(reserved.ids)
}

/** MCP 업로드 하나를 시작한다. sizeBytes는 선언한 크기이고, 받기 전에는 모르는 URL 가져오기만 null이다. */
export async function beginUpload(
  actor: Pick<Actor, 'userId'>,
  upload: {
    kind: 'presigned' | 'import'
    objectKey: string | null
    sizeBytes: number | null
    ttlMs: number
  }
): Promise<ServiceResult<string>> {
  const started = await beginUploads(actor, {
    kind: upload.kind,
    uploads: [{ objectKey: upload.objectKey, sizeBytes: upload.sizeBytes }],
    ttlMs: upload.ttlMs,
    hourlyLimit: UPLOADS_PER_HOUR,
  })
  return started.ok ? ok(started.data[0]!) : started
}

// 임대한 기록의 객체는 어디에도 쓰이지 않을 때만 지운다. 저장된 이미지의 기록도 만료되면 여기로 오기
// 때문이다. 기록은 객체를 지웠거나 남기기로 확인한 뒤에만 닫는다. 참조 확인이나 삭제가 실패하면
// 닫지 않고 두어 임대가 끝난 뒤 다시 시도한다(닫아 버리면 쓰이지 않는 객체가 영영 남는다).
//
// 쓰이고 있는 객체도 이미지일 때만 남긴다. 이미지 칸에 저장하는 값은 저장할 때 확인하지만, Markdown 본문에
// 직접 적은 업로드 주소는 확인을 거치지 않는다. 확인 없이 남기면 이미지가 아닌 파일을 올리고 그 주소를
// 본문에 적어 두는 것으로 이미지 도메인에 계속 둘 수 있다.
//
// 업로드 URL이 살아 있는 동안에는 내용이 바뀌거나 지운 키에 다시 올라올 수 있으므로, 발급한 지 15분이
// 지나지 않은 기록은 닫지 않고 다음 정리로 넘긴다. 이번에 잡은 기록 수를 돌려준다.
export async function cleanUpAbandonedUploads(now: Date): Promise<number> {
  try {
    // 지울 수 없는 동안에는 기록도 잡지 않는다. 전환한 뒤 첫 정리가 이어서 치운다.
    if (!(await mayRemoveImages())) return 0
    const claimed = await claimExpiredUploads(
      now,
      CLEANUP_BATCH,
      CLEANUP_LEASE_MS,
      new Date(now.getTime() - SETTLED_RETENTION_MS)
    )
    const referenced = await findReferencedImageKeysOrThrow(
      claimed.flatMap(({ objectKey }) => (objectKey ? [objectKey] : []))
    )
    await Promise.all(
      claimed.map(async ({ id, objectKey, createdAt }) => {
        const urlMayBeLive =
          now.getTime() - createdAt.getTime() <
          PRESIGNED_UPLOAD_TTL_SECONDS * 1000
        try {
          if (objectKey && !referenced.has(objectKey)) {
            await deleteImage(objectKey)
          } else if (objectKey && !urlMayBeLive) {
            // 읽지 못하면 예외라 닫지 않는다. 지우는 것은 이미지가 아니라고 확인했을 때뿐이다.
            if (!(await isStoredImage(objectKey))) {
              logger.warn(
                'mcp.images.cleanup',
                'Deleted an upload that a saved row links to but that is not an image',
                { objectKey }
              )
              await deleteImage(objectKey)
            }
          }
          if (objectKey && urlMayBeLive) return
          await finishUploadCleanup(id)
        } catch (error) {
          logger.error('mcp.images.cleanup', error, { id, objectKey })
        }
      })
    )
    await pruneSettledUploads(new Date(now.getTime() - SETTLED_RETENTION_MS))
    return claimed.length
  } catch (error) {
    logger.error('mcp.images.cleanup', error)
    return 0
  }
}

/**
 * 만료된 기록을 남김없이 치운다. 하루 한 번 도는 정리가 부른다. 업로드 요청마다 조금씩 치우는 것만으로는
 * 한 번에 많이 올린 원본이 밀린다. 잡은 기록은 임대 동안 다시 잡히지 않으므로 끝이 난다.
 */
export async function cleanUpAllAbandonedUploads(now: Date): Promise<void> {
  while ((await cleanUpAbandonedUploads(now)) === CLEANUP_BATCH);
}

// 검증 실패 객체도 삭제 후 거절로 남겨 한도에 포함한다. 삭제에 실패했거나 발급한 업로드 URL로 같은 키에 다시
// 올릴 수 있으면(키로 가리킨 기록), 닫지 않고 즉시 만료시켜 정리가 다시 지우게 한다.
export async function rejectUpload(
  target: { id: string } | { objectKey: string },
  objectKey?: string
) {
  try {
    if (objectKey) {
      try {
        await deleteImage(objectKey)
      } catch (error) {
        logger.error('mcp.images.discard', error, { key: objectKey })
        await expireUploadNow(target)
        return
      }
      if ('objectKey' in target) {
        await expireUploadNow(target)
        return
      }
    }
    await markUploadRejected(target)
  } catch (error) {
    logger.error('mcp.images.reject', error, { ...target })
  }
}
