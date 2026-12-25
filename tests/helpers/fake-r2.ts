/**
 * `@/lib/server/storage/r2`를 대신하는 메모리 버킷. 조건부 요청(ETag)과 복사, 나열을 R2처럼 처리한다.
 * `vi.mock('@/lib/server/storage/r2', async () => (await import('@/tests/helpers/fake-r2')).fakeR2)`로 쓴다.
 */
import { createHash } from 'node:crypto'
import { vi } from 'vitest'

export type FakeObject = {
  bytes: Uint8Array
  contentType?: string
  contentDisposition?: string
  contentEncoding?: string
  lastModified: Date
  etag: string
}

export const bucket = new Map<string, FakeObject>()

/** 업로더가 PUT URL로 올린 것처럼 객체를 넣는다(같은 키면 덮어쓴다). */
export function putObject(
  key: string,
  bytes: Uint8Array,
  headers: Pick<
    Partial<FakeObject>,
    'contentType' | 'contentDisposition' | 'contentEncoding' | 'lastModified'
  > = {}
) {
  bucket.set(key, {
    lastModified: new Date(),
    ...headers,
    bytes,
    etag: `"${createHash('md5').update(bytes).digest('hex')}"`,
  })
}

const named = (name: string) => Object.assign(new Error(name), { name })

function existing(key: string, missing = 'NoSuchKey') {
  const object = bucket.get(key)
  if (!object) throw named(missing)
  return object
}

function matching(key: string, etag: string | undefined) {
  const object = existing(key)
  if (etag !== undefined && object.etag !== etag) {
    throw named('PreconditionFailed')
  }
  return object
}

export const fakeR2 = {
  PRESIGNED_UPLOAD_TTL_SECONDS: 900,
  presignSizedImageUpload: vi.fn(async () => 'https://r2.example/put'),
  isPreconditionFailed: (error: unknown) =>
    (error as { name?: string } | null)?.name === 'PreconditionFailed',
  headImage: vi.fn(async (key: string) => {
    const object = existing(key, 'NotFound')
    return {
      ContentLength: object.bytes.length,
      ContentType: object.contentType,
      ContentDisposition: object.contentDisposition,
      ContentEncoding: object.contentEncoding,
      ETag: object.etag,
    }
  }),
  readImageHead: vi.fn(async (key: string, etag?: string) =>
    matching(key, etag).bytes.slice(0, 32)
  ),
  copyImage: vi.fn(
    async (
      sourceKey: string,
      targetKey: string,
      { etag, contentType }: { etag: string; contentType: string }
    ) => {
      const source = matching(sourceKey, etag)
      // MetadataDirective: REPLACE. 원본의 헤더는 따라오지 않는다.
      bucket.set(targetKey, {
        bytes: source.bytes,
        etag: source.etag,
        contentType,
        lastModified: new Date(),
      })
    }
  ),
  deleteImage: vi.fn(async (key: string) => {
    bucket.delete(key)
  }),
  listImages: vi.fn(
    async (prefix: string, startAfter: string | undefined, limit: number) => {
      const keys = [...bucket.keys()]
        .filter((key) => key.startsWith(prefix) && key > (startAfter ?? ''))
        .sort()
      return {
        images: keys.slice(0, limit).map((key) => {
          const object = bucket.get(key)!
          return {
            key,
            sizeBytes: object.bytes.length,
            lastModified: object.lastModified,
            etag: object.etag,
          }
        }),
        done: keys.length <= limit,
      }
    }
  ),
  readImage: vi.fn(async (key: string, etag: string) => {
    const object = matching(key, etag)
    return { bytes: object.bytes, contentType: object.contentType }
  }),
  replaceImage: vi.fn(
    async (
      key: string,
      bytes: Uint8Array,
      { etag, contentType }: { etag: string; contentType: string | undefined }
    ) => {
      // 지워진 객체에 대한 If-Match도 실패다(되살리지 않는다).
      if (!bucket.has(key)) throw named('PreconditionFailed')
      matching(key, etag)
      putObject(key, bytes, { contentType })
    }
  ),
}
