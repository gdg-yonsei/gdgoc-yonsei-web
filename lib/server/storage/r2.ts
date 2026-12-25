// 호출부는 객체 키만 다룬다. 버킷 이름·S3 명령을 만드는 R2 접근은 이 모듈에 둔다.
import 'server-only'

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { stripImageMetadata } from '@/lib/image-metadata'
import { getR2BucketEnv } from '@/lib/server/env'
import { logger } from '@/lib/server/logger'
import {
  normalizeR2ImageObjectKey,
  type R2ImagePrefix,
} from '@/lib/server/storage/object-key'
import { r2Client } from '@/lib/server/storage/r2-client'
import {
  logSkippedRemoval,
  mayRemoveImages,
} from '@/lib/server/storage/removal-gate'
import { recordRemovedImages } from '@/lib/server/uploads/upload-records'

/** 사전 서명 업로드 URL 유효 시간(초). 웹과 MCP 모두 크기·형식을 서명에 넣고 15분만 연다. */
export const PRESIGNED_UPLOAD_TTL_SECONDS = 900

const HEAD_BYTES = 32

const bucket = () => getR2BucketEnv().R2_BUCKET_NAME

/**
 * 이미 있는 이미지를 지우거나 바꾸는 요청이 거절됐다는 예외(removal-gate.ts). 부르는 쪽이 지운 것으로 여기고 업로드
 * 기록을 닫으면 그 객체는 영영 남으므로, 건너뛰지 않고 던진다.
 */
async function assertMayRemove() {
  if (await mayRemoveImages()) return
  logSkippedRemoval(1)
  throw new Error('Stored images are locked until the data copy is complete.')
}

// PUT URL은 크기·Content-Type을 서명해 서버를 거치지 않는 업로드도 R2가 선언대로 제한한다.
// Content-Type을 서명하지 않으면 업로더가 text/html 같은 형식으로 올려 이미지 도메인에서
// 스크립트를 실행시킬 수 있으므로, 서명하지 않는 발급 함수는 두지 않는다.
export async function presignSizedImageUpload(
  key: string,
  contentType: string,
  contentLength: number
): Promise<string> {
  return getSignedUrl(
    r2Client,
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      ContentType: contentType,
      ContentLength: contentLength,
    }),
    {
      expiresIn: PRESIGNED_UPLOAD_TTL_SECONDS,
      signableHeaders: new Set(['content-type', 'content-length']),
    }
  )
}

/** 객체 메타데이터(크기, Content-Type, ETag)를 조회한다. 객체가 없으면 S3 예외를 던진다. */
export function headImage(key: string) {
  return r2Client.send(new HeadObjectCommand({ Bucket: bucket(), Key: key }))
}

/**
 * 조건(`IfMatch`, `CopySourceIfMatch`)이 맞지 않아 R2가 거절한 요청인지. 확인한 뒤에 객체의 내용이
 * 바뀌었거나 객체가 지워졌다는 뜻이다.
 */
export function isPreconditionFailed(error: unknown): boolean {
  const failure = error as {
    name?: string
    $metadata?: { httpStatusCode?: number }
  } | null
  return (
    failure?.name === 'PreconditionFailed' ||
    failure?.$metadata?.httpStatusCode === 412
  )
}

/**
 * 매직 바이트 검사용으로 객체의 앞부분만 Range 요청으로 읽는다.
 * `etag`를 주면 그 내용일 때만 읽는다(달라졌으면 `isPreconditionFailed`인 예외).
 */
export async function readImageHead(
  key: string,
  etag?: string
): Promise<Uint8Array> {
  const object = await r2Client.send(
    new GetObjectCommand({
      Bucket: bucket(),
      Key: key,
      Range: `bytes=0-${HEAD_BYTES - 1}`,
      IfMatch: etag,
    })
  )
  return object.Body
    ? new Uint8Array(await object.Body.transformToByteArray())
    : new Uint8Array()
}

/**
 * 객체를 R2 안에서 다른 키로 복사한다(내용이 서버를 거치지 않는다). 원본의 ETag가 `etag`일 때만
 * 복사하므로 확인한 내용과 다른 내용이 복사되지 않는다(달라졌으면 `isPreconditionFailed`인 예외).
 * 헤더는 원본 것을 버리고 Content-Type만 새로 적는다. 업로더가 서명 밖에서 붙인
 * Content-Disposition 같은 헤더가 복사본에 따라오지 않는다.
 */
export async function copyImage(
  sourceKey: string,
  targetKey: string,
  { etag, contentType }: { etag: string; contentType: string }
): Promise<void> {
  await r2Client.send(
    new CopyObjectCommand({
      Bucket: bucket(),
      Key: targetKey,
      // CopySource는 SDK가 인코딩하지 않고 헤더에 그대로 넣는다.
      CopySource: [bucket(), ...sourceKey.split('/')]
        .map(encodeURIComponent)
        .join('/'),
      CopySourceIfMatch: etag,
      MetadataDirective: 'REPLACE',
      ContentType: contentType,
    })
  )
}

export type ListedImage = {
  key: string
  sizeBytes: number
  lastModified: Date
  etag: string
}

/**
 * `prefix` 아래 객체를 키 순서로 `startAfter` 다음부터 최대 `limit`개 나열한다.
 * `done`이면 그 뒤에 남은 객체가 없다.
 */
export async function listImages(
  prefix: string,
  startAfter: string | undefined,
  limit: number
): Promise<{ images: ListedImage[]; done: boolean }> {
  const page = await r2Client.send(
    new ListObjectsV2Command({
      Bucket: bucket(),
      Prefix: prefix,
      StartAfter: startAfter,
      MaxKeys: limit,
    })
  )
  return {
    images: (page.Contents ?? []).flatMap((object) =>
      object.Key && object.ETag && object.LastModified
        ? [
            {
              key: object.Key,
              sizeBytes: object.Size ?? 0,
              lastModified: object.LastModified,
              etag: object.ETag,
            },
          ]
        : []
    ),
    done: !page.IsTruncated,
  }
}

/** 객체 전체를 메모리로 읽는다. 크기를 확인한 작은 객체에만 쓴다. 내용이 `etag`일 때만 읽는다. */
export async function readImage(
  key: string,
  etag: string
): Promise<{ bytes: Uint8Array; contentType: string | undefined }> {
  const object = await r2Client.send(
    new GetObjectCommand({ Bucket: bucket(), Key: key, IfMatch: etag })
  )
  if (!object.Body) throw new Error('The stored object has no body.')
  return {
    bytes: new Uint8Array(await object.Body.transformToByteArray()),
    contentType: object.ContentType,
  }
}

/**
 * 같은 키의 내용을 바꾼다. 객체가 아직 있고 내용이 `etag`일 때만 쓴다(R2는 이 조건을 쓰기와 함께
 * 한 번에 확인한다). 읽은 뒤에 지워진 객체를 되살리거나 새로 올라온 내용을 덮어쓰지 않는다.
 */
export async function replaceImage(
  key: string,
  bytes: Uint8Array,
  { etag, contentType }: { etag: string; contentType: string | undefined }
): Promise<void> {
  await assertMayRemove()
  await r2Client.send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: bytes,
      ContentType: contentType,
      IfMatch: etag,
    })
  )
}

export async function deleteImage(key: string): Promise<void> {
  await assertMayRemove()
  await r2Client.send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }))
}

// 삭제 요청 실패는 예외 대신 false다. true는 요청 처리만 뜻하며 모든 객체 삭제를 보장하지 않는다.
// 아직 지울 수 없어 남긴 것도 실패가 아니라 true다. 적어 두면 전환한 뒤 업로드 정리가 지운다. 적지 못하면 false다.
export async function deleteImages(keys: readonly string[]): Promise<boolean> {
  if (keys.length === 0) {
    return true
  }

  try {
    if (!(await mayRemoveImages())) {
      logSkippedRemoval(keys.length)
      await recordRemovedImages(keys)
      return true
    }
    await r2Client.send(
      new DeleteObjectsCommand({
        Bucket: bucket(),
        Delete: { Objects: keys.map((key) => ({ Key: key })) },
      })
    )
    return true
  } catch (error) {
    logger.error('r2.delete-images', error, { imageKeyCount: keys.length })
    return false
  }
}

// 미참조 이미지 삭제는 우리 버킷의 해당 접두사만 대상으로 한다. 외부 URL·기본 이미지는 제외한다.
// 다른 행이 아직 쓰는 객체는 지우지 않는다. 남의 이미지 URL을 자기 항목에 넣었다가 빼는
// 방법으로 그 이미지를 지울 수 없게 하기 위해서다. 실패는 호출 서비스로 전달한다.
export async function deleteRemovedImages({
  previousImages,
  nextImages,
  previousMainImage,
  nextMainImage,
  prefix,
  findReferencedKeys,
}: {
  previousImages: readonly string[]
  nextImages: readonly string[]
  previousMainImage?: string | null
  nextMainImage?: string | null
  prefix: Extract<R2ImagePrefix, 'projects' | 'sessions'>
  /** DB 커밋 뒤에도 어떤 행이 참조하는 키를 돌려준다(storage/image-references.ts). */
  findReferencedKeys: (keys: readonly string[]) => Promise<ReadonlySet<string>>
}): Promise<void> {
  const nextImageSet = new Set(nextImages)
  const removedImages = previousImages.filter(
    (image) => !nextImageSet.has(image)
  )

  if (previousMainImage && previousMainImage !== nextMainImage) {
    removedImages.push(previousMainImage)
  }

  const imageKeys = [
    ...new Set(
      removedImages
        .map((imageUrl) => normalizeR2ImageObjectKey(imageUrl, prefix))
        .filter((imageKey): imageKey is string => Boolean(imageKey))
    ),
  ]
  if (imageKeys.length === 0) return

  const referencedKeys = await findReferencedKeys(imageKeys)
  const unusedKeys = imageKeys.filter((key) => !referencedKeys.has(key))
  if (unusedKeys.length === 0) return
  if (!(await mayRemoveImages())) {
    logSkippedRemoval(unusedKeys.length)
    await recordRemovedImages(unusedKeys)
    return
  }
  await Promise.all(unusedKeys.map((imageKey) => deleteImage(imageKey)))
}

// 5MB 파트(R2의 최소 크기)를 하나씩 스트리밍한다. maxBytes 초과 시 abort하고 미완성 멀티파트도 정리한다.
// 동시 전송 수(uploads/transfer-slots.ts)와 곱한 값이 서버가 쥐는 버퍼의 상한이다.
// EXIF 같은 메타데이터는 빼고 저장한다(lib/image-metadata.ts). 한도는 받은 바이트로 세므로 버려지는
// 메타데이터도 포함된다. 매직 바이트 검사에 쓸 HEAD_BYTES와 저장한 크기를 반환한다.
export async function streamImageToR2(
  key: string,
  body: ReadableStream<Uint8Array>,
  contentType: string,
  maxBytes: number
): Promise<{ sizeBytes: number; head: Uint8Array }> {
  let received = 0
  let stored = 0
  const head = new Uint8Array(HEAD_BYTES)
  let headLength = 0

  const limited = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength
        if (headLength < HEAD_BYTES) {
          const take = chunk.subarray(0, HEAD_BYTES - headLength)
          head.set(take, headLength)
          headLength += take.byteLength
        }
        if (received > maxBytes) {
          controller.error(new Error('TOO_LARGE'))
          return
        }
        controller.enqueue(chunk)
      },
    })
  )
  const cleaned = stripImageMetadata(limited).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        stored += chunk.byteLength
        controller.enqueue(chunk)
      },
    })
  )

  const upload = new Upload({
    client: r2Client,
    params: {
      Bucket: bucket(),
      Key: key,
      Body: cleaned,
      ContentType: contentType,
    },
    partSize: 5 * 1024 * 1024,
    queueSize: 1,
    leavePartsOnError: false,
  })
  await upload.done()

  return { sizeBytes: stored, head: head.slice(0, headLength) }
}

// 클라이언트가 R2로 바로 올린 객체는 원본 그대로다. 메타데이터를 뺀 내용으로 같은 키에 다시 쓴다.
// 읽기는 기존 객체의 내용을 끝까지 받고, 쓰기는 전송이 끝날 때 한 번에 바뀌므로 도중에 실패하면
// 기존 객체가 그대로 남는다. 다시 쓰면서 업로더가 붙인 서명 밖의 헤더(Content-Disposition 등)도 사라진다.
// 반환하는 head는 실제로 읽은 객체의 앞부분이다.
export async function stripStoredImageMetadata(
  key: string,
  contentType: string,
  maxBytes: number
): Promise<{ sizeBytes: number; head: Uint8Array }> {
  const object = await r2Client.send(
    new GetObjectCommand({ Bucket: bucket(), Key: key })
  )
  if (!object.Body) throw new Error('The stored object has no body.')

  return streamImageToR2(
    key,
    object.Body.transformToWebStream() as ReadableStream<Uint8Array>,
    contentType,
    maxBytes
  )
}
