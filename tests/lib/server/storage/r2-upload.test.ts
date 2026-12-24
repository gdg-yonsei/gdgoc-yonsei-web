import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { afterEach, describe, expect, it, vi } from 'vitest'

// 가짜 Upload가 R2에 저장했을 바이트. 키별로 모은다.
const stored = vi.hoisted(() => new Map<string, Uint8Array>())

vi.mock('@/lib/server/storage/r2-client', () => ({
  r2Client: new S3Client({
    region: 'auto',
    endpoint: 'https://account.r2.cloudflarestorage.com',
    credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
  }),
}))
vi.mock('@/lib/server/env', () => ({
  getR2BucketEnv: () => ({ R2_BUCKET_NAME: 'bucket' }),
}))
vi.mock('@aws-sdk/lib-storage', () => ({
  // 실제 멀티파트 대신 Body 스트림을 끝까지 읽는다(한도 검사가 스트림에서 일어난다).
  Upload: class {
    constructor(
      private readonly options: {
        params: { Key: string; Body: ReadableStream<Uint8Array> }
      }
    ) {}
    async done() {
      const { Key, Body } = this.options.params
      stored.set(Key, new Uint8Array(await new Response(Body).arrayBuffer()))
      return {}
    }
  },
}))

import {
  presignSizedImageUpload,
  streamImageToR2,
  stripStoredImageMetadata,
} from '@/lib/server/storage/r2'

afterEach(() => {
  stored.clear()
  vi.restoreAllMocks()
})

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))
const concat = (...parts: Uint8Array[]) =>
  new Uint8Array(parts.flatMap((part) => [...part]))
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const pngChunk = (type: string, body: Uint8Array) =>
  concat(
    new Uint8Array([0, 0, 0, body.length]),
    ascii(type),
    body,
    new Uint8Array(4)
  )
const CLEAN_PNG = concat(
  new Uint8Array(PNG_SIGNATURE),
  pngChunk('IHDR', new Uint8Array(13)),
  pngChunk('IDAT', ascii('pixels')),
  pngChunk('IEND', new Uint8Array(0))
)
/** 글 청크에 위치 정보를 담은 PNG. bytes만큼의 메타데이터가 붙는다. */
const pngWithMetadata = (bytes = 40) =>
  concat(
    CLEAN_PNG.subarray(0, 33),
    pngChunk('tEXt', ascii('GPS\0'.padEnd(bytes, 'x'))),
    CLEAN_PNG.subarray(33)
  )

function streamOf(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

describe('presignSizedImageUpload', () => {
  it('signs content-type and content-length so R2 rejects other sizes', async () => {
    const url = new URL(
      await presignSizedImageUpload('sessions/a.png', 'image/png', 1234)
    )
    const signed = url.searchParams.get('X-Amz-SignedHeaders') ?? ''
    expect(signed.split(';')).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'host'])
    )
    expect(Number(url.searchParams.get('X-Amz-Expires'))).toBe(900)
  })
})

describe('streamImageToR2', () => {
  it('uploads and returns the size and leading bytes', async () => {
    const result = await streamImageToR2(
      'sessions/a.png',
      streamOf(
        new Uint8Array([0x89, 0x50]),
        new Uint8Array([0x4e, 0x47, 1, 2])
      ),
      'image/png',
      100
    )
    expect(result.sizeBytes).toBe(6)
    expect([...result.head.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('stores the image without its metadata and reports the stored size', async () => {
    const dirty = pngWithMetadata()
    const result = await streamImageToR2(
      'sessions/a.png',
      streamOf(dirty.subarray(0, 50), dirty.subarray(50)),
      'image/png',
      1000
    )
    expect(stored.get('sessions/a.png')).toEqual(CLEAN_PNG)
    expect(result.sizeBytes).toBe(CLEAN_PNG.length)
    expect([...result.head.slice(0, 8)]).toEqual(PNG_SIGNATURE)
  })

  it('counts removed metadata toward the limit', async () => {
    // 저장되는 크기가 아니라 받은 크기로 센다. 버려지는 메타데이터를 끝없이 보내 전송을 붙잡아 둘 수 없다.
    await expect(
      streamImageToR2(
        'sessions/a.png',
        streamOf(pngWithMetadata(200)),
        'image/png',
        CLEAN_PNG.length + 100
      )
    ).rejects.toThrow('TOO_LARGE')
  })

  it('aborts once the stream passes the limit', async () => {
    await expect(
      streamImageToR2(
        'sessions/a.png',
        streamOf(new Uint8Array(6), new Uint8Array(6)),
        'image/png',
        10
      )
    ).rejects.toThrow('TOO_LARGE')
  })
})

describe('stripStoredImageMetadata', () => {
  it('rewrites the stored object under the same key without its metadata', async () => {
    // send는 콜백 형태의 오버로드도 있어, 응답을 돌려주는 가짜 구현은 타입을 맞춰 넘긴다.
    const respond = () =>
      Promise.resolve({
        Body: { transformToWebStream: () => streamOf(pngWithMetadata()) },
      })
    const send = vi
      .spyOn(S3Client.prototype, 'send')
      .mockImplementation(respond as never)

    const result = await stripStoredImageMetadata(
      'projects/a.png',
      'image/png',
      1000
    )

    const command = send.mock.calls[0]![0]
    expect(command).toBeInstanceOf(GetObjectCommand)
    expect(command.input).toEqual({ Bucket: 'bucket', Key: 'projects/a.png' })
    expect(stored.get('projects/a.png')).toEqual(CLEAN_PNG)
    expect(result.sizeBytes).toBe(CLEAN_PNG.length)
    expect([...result.head.slice(0, 8)]).toEqual(PNG_SIGNATURE)
  })
})
