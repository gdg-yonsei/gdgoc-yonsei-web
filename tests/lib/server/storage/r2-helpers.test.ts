import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetSignedUrl = vi.fn()
const mockR2Send = vi.fn()

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: mockGetSignedUrl,
}))

vi.mock('@/lib/server/storage/r2-client', () => ({
  r2Client: {
    send: mockR2Send,
  },
}))

describe('R2 helper utilities', () => {
  const previousBucketName = process.env.R2_BUCKET_NAME

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.R2_BUCKET_NAME = 'test-bucket'
  })

  afterEach(() => {
    process.env.R2_BUCKET_NAME = previousBucketName
  })

  it('generates presigned url with expected command input', async () => {
    mockGetSignedUrl.mockResolvedValue('https://signed.example/upload')

    const { presignSizedImageUpload } = await import('@/lib/server/storage/r2')

    const signedUrl = await presignSizedImageUpload(
      'images/file.png',
      'image/png',
      1234
    )

    expect(signedUrl).toBe('https://signed.example/upload')
    expect(mockGetSignedUrl).toHaveBeenCalledTimes(1)

    const [, command, options] = mockGetSignedUrl.mock.calls[0]!
    expect((command as { input: Record<string, unknown> }).input).toEqual({
      Bucket: 'test-bucket',
      Key: 'images/file.png',
      ContentType: 'image/png',
      ContentLength: 1234,
    })
    // 형식과 크기가 서명에 들어가야 업로더가 다른 Content-Type·크기로 올릴 수 없다.
    expect(options).toEqual({
      expiresIn: 900,
      signableHeaders: new Set(['content-type', 'content-length']),
    })
  })

  it('offers no way to presign an upload without signing its type and size', async () => {
    const r2 = await import('@/lib/server/storage/r2')

    expect(r2).not.toHaveProperty('presignImageUpload')
  })

  it('throws when R2 bucket env is missing for presigned url generation', async () => {
    delete process.env.R2_BUCKET_NAME

    const { presignSizedImageUpload } = await import('@/lib/server/storage/r2')

    await expect(
      presignSizedImageUpload('images/file.png', 'image/png', 10)
    ).rejects.toThrow('R2_BUCKET_NAME is not set in environment variables.')
    expect(mockGetSignedUrl).not.toHaveBeenCalled()
  })

  it('returns true immediately for empty delete list', async () => {
    const { deleteImages } = await import('@/lib/server/storage/r2')

    await expect(deleteImages([])).resolves.toBe(true)
    expect(mockR2Send).not.toHaveBeenCalled()
  })

  it('deletes provided object keys from configured bucket', async () => {
    mockR2Send.mockResolvedValue({ Deleted: [{ Key: 'images/file.png' }] })

    const { deleteImages } = await import('@/lib/server/storage/r2')

    const result = await deleteImages(['images/file.png', 'images/file-2.png'])

    expect(result).toBe(true)
    expect(mockR2Send).toHaveBeenCalledTimes(1)

    const [deleteCommand] = mockR2Send.mock.calls[0]!
    expect((deleteCommand as { input: Record<string, unknown> }).input).toEqual(
      {
        Bucket: 'test-bucket',
        Delete: {
          Objects: [{ Key: 'images/file.png' }, { Key: 'images/file-2.png' }],
        },
      }
    )
  })

  it('returns false if delete fails or bucket env is missing', async () => {
    const { deleteImages } = await import('@/lib/server/storage/r2')

    delete process.env.R2_BUCKET_NAME
    await expect(deleteImages(['images/file.png'])).resolves.toBe(false)

    process.env.R2_BUCKET_NAME = 'test-bucket'
    mockR2Send.mockRejectedValue(new Error('network issue'))
    await expect(deleteImages(['images/file.png'])).resolves.toBe(false)
  })

  it('deletes only our removed images, one request per key', async () => {
    process.env.NEXT_PUBLIC_IMAGE_URL = 'https://cdn.example/'
    mockR2Send.mockResolvedValue({})

    const { deleteRemovedImages } = await import('@/lib/server/storage/r2')

    await deleteRemovedImages({
      previousImages: [
        'https://cdn.example/projects/kept.png',
        'https://cdn.example/projects/removed.png',
        'https://elsewhere.example/projects/foreign.png',
      ],
      nextImages: ['https://cdn.example/projects/kept.png'],
      previousMainImage: 'https://cdn.example/projects/old-main.png',
      nextMainImage: 'https://cdn.example/projects/new-main.png',
      prefix: 'projects',
      findReferencedKeys: () => Promise.resolve(new Set<string>()),
    })

    const keys = mockR2Send.mock.calls.map(
      ([command]) => (command as { input: { Key: string } }).input.Key
    )
    expect(keys.sort()).toEqual([
      'projects/old-main.png',
      'projects/removed.png',
    ])
  })

  it('keeps removed images that another row still references', async () => {
    process.env.NEXT_PUBLIC_IMAGE_URL = 'https://cdn.example/'
    mockR2Send.mockResolvedValue({})
    const findReferencedKeys = vi.fn(() =>
      Promise.resolve(new Set(['projects/victim.png']))
    )

    const { deleteRemovedImages } = await import('@/lib/server/storage/r2')

    // 남의 이미지 URL을 자기 항목에 넣었다가 빼도 그 객체는 지워지지 않아야 한다.
    await deleteRemovedImages({
      previousImages: [
        'https://cdn.example/projects/victim.png',
        'https://cdn.example/projects/victim.png?cache=1',
        'https://cdn.example/projects/mine.png',
      ],
      nextImages: [],
      previousMainImage: null,
      nextMainImage: null,
      prefix: 'projects',
      findReferencedKeys,
    })

    expect(findReferencedKeys).toHaveBeenCalledWith([
      'projects/victim.png',
      'projects/mine.png',
    ])
    const keys = mockR2Send.mock.calls.map(
      ([command]) => (command as { input: { Key: string } }).input.Key
    )
    expect(keys).toEqual(['projects/mine.png'])
  })

  it('does not look up references when nothing of ours was removed', async () => {
    process.env.NEXT_PUBLIC_IMAGE_URL = 'https://cdn.example/'
    const findReferencedKeys = vi.fn(() => Promise.resolve(new Set<string>()))

    const { deleteRemovedImages } = await import('@/lib/server/storage/r2')

    await deleteRemovedImages({
      previousImages: ['https://elsewhere.example/projects/foreign.png'],
      nextImages: [],
      prefix: 'projects',
      findReferencedKeys,
    })

    expect(findReferencedKeys).not.toHaveBeenCalled()
    expect(mockR2Send).not.toHaveBeenCalled()
  })

  const sentInput = () =>
    (mockR2Send.mock.calls[0]![0] as { input: Record<string, unknown> }).input

  // 저장할 때 확인한 내용만, 업로더가 붙인 헤더 없이 새 키로 복사한다.
  it('copies an object only while it still holds the checked content, and replaces its headers', async () => {
    mockR2Send.mockResolvedValue({})
    const { copyImage } = await import('@/lib/server/storage/r2')

    await copyImage('users/member-1/a.png', 'users/member-1/b.png', {
      etag: '"checked"',
      contentType: 'image/png',
    })

    expect(sentInput()).toEqual({
      Bucket: 'test-bucket',
      Key: 'users/member-1/b.png',
      CopySource: 'test-bucket/users/member-1/a.png',
      CopySourceIfMatch: '"checked"',
      MetadataDirective: 'REPLACE',
      ContentType: 'image/png',
    })
  })

  it('URL-encodes the copy source', async () => {
    mockR2Send.mockResolvedValue({})
    const { copyImage } = await import('@/lib/server/storage/r2')

    await copyImage('projects/a b+c.png', 'projects/d.png', {
      etag: '"e"',
      contentType: 'image/png',
    })

    expect(sentInput().CopySource).toBe('test-bucket/projects/a%20b%2Bc.png')
  })

  it('reads the leading bytes only of the content it was asked about', async () => {
    mockR2Send.mockResolvedValue({
      Body: { transformToByteArray: async () => new Uint8Array([1, 2]) },
    })
    const { readImageHead } = await import('@/lib/server/storage/r2')

    await expect(readImageHead('projects/a.png', '"checked"')).resolves.toEqual(
      new Uint8Array([1, 2])
    )
    expect(sentInput()).toEqual({
      Bucket: 'test-bucket',
      Key: 'projects/a.png',
      Range: 'bytes=0-31',
      IfMatch: '"checked"',
    })
  })

  // 읽은 뒤에 지워진 객체를 되살리거나 새로 올라온 내용을 덮어쓰지 않는다.
  it('rewrites an object only while it is still the one that was read', async () => {
    mockR2Send.mockResolvedValue({})
    const { readImage, replaceImage } = await import('@/lib/server/storage/r2')

    await replaceImage('users/a.jpg', new Uint8Array([9]), {
      etag: '"read"',
      contentType: 'image/jpeg',
    })
    expect(sentInput()).toEqual({
      Bucket: 'test-bucket',
      Key: 'users/a.jpg',
      Body: new Uint8Array([9]),
      ContentType: 'image/jpeg',
      IfMatch: '"read"',
    })

    mockR2Send.mockClear()
    mockR2Send.mockResolvedValue({
      ContentType: 'image/jpeg',
      Body: { transformToByteArray: async () => new Uint8Array([7]) },
    })
    await expect(readImage('users/a.jpg', '"listed"')).resolves.toEqual({
      bytes: new Uint8Array([7]),
      contentType: 'image/jpeg',
    })
    expect(sentInput()).toEqual({
      Bucket: 'test-bucket',
      Key: 'users/a.jpg',
      IfMatch: '"listed"',
    })
  })

  it('lists a page of objects after a key', async () => {
    const lastModified = new Date('2026-01-01T00:00:00Z')
    mockR2Send.mockResolvedValue({
      IsTruncated: true,
      Contents: [
        {
          Key: 'users/b.png',
          Size: 5,
          ETag: '"b"',
          LastModified: lastModified,
        },
      ],
    })
    const { listImages } = await import('@/lib/server/storage/r2')

    await expect(listImages('users/', 'users/a.png', 50)).resolves.toEqual({
      images: [{ key: 'users/b.png', sizeBytes: 5, etag: '"b"', lastModified }],
      done: false,
    })
    expect(sentInput()).toEqual({
      Bucket: 'test-bucket',
      Prefix: 'users/',
      StartAfter: 'users/a.png',
      MaxKeys: 50,
    })
  })

  it('recognises a request that R2 refused because the object changed', async () => {
    const { isPreconditionFailed } = await import('@/lib/server/storage/r2')

    expect(
      isPreconditionFailed(
        Object.assign(new Error('x'), { name: 'PreconditionFailed' })
      )
    ).toBe(true)
    expect(
      isPreconditionFailed(
        Object.assign(new Error('x'), { $metadata: { httpStatusCode: 412 } })
      )
    ).toBe(true)
    expect(isPreconditionFailed(new Error('timeout'))).toBe(false)
  })
})
