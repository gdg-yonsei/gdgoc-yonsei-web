import { beforeEach, describe, expect, it, vi } from 'vitest'

const r2 = vi.hoisted(() => ({
  PRESIGNED_UPLOAD_TTL_SECONDS: 900,
  presignSizedImageUpload: vi.fn(),
  headImage: vi.fn(),
  readImageHead: vi.fn(),
  deleteImage: vi.fn(),
  streamImageToR2: vi.fn(),
  stripStoredImageMetadata: vi.fn(),
}))
const remote = vi.hoisted(() => ({ fetchPublicImage: vi.fn() }))
const records = vi.hoisted(() => ({
  reserveUploads: vi.fn(),
  assignUploadKey: vi.fn(),
  markUploadCompleted: vi.fn(),
  markUploadRejected: vi.fn(),
  expireUploadNow: vi.fn(),
  claimExpiredUploads: vi.fn(),
  finishUploadCleanup: vi.fn(),
  pruneSettledUploads: vi.fn(),
}))
vi.mock('@/lib/server/uploads/upload-records', () => records)
const references = vi.hoisted(() => ({
  findReferencedImageKeysOrThrow: vi.fn(),
}))
vi.mock('@/lib/server/storage/image-references', () => references)
// 정리는 응답 뒤에 돈다. 테스트는 맡겨진 작업을 직접 실행한다.
const afterResponse = vi.hoisted(() => ({ runAfterResponse: vi.fn() }))
vi.mock('@/lib/server/after-response', () => afterResponse)
const runCleanup = () => afterResponse.runAfterResponse.mock.calls[0]![1]()

vi.mock('@/lib/server/storage/r2', () => r2)
vi.mock('@/lib/server/uploads/remote-fetch', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/uploads/remote-fetch')
  >()),
  fetchPublicImage: remote.fetchPublicImage,
}))
vi.mock('@/lib/server/env', () => ({
  getR2BucketEnv: () => ({ R2_BUCKET_NAME: 'test-bucket' }),
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))
vi.mock('@/lib/server/env-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/env-core')>()),
  getAuthEnv: () => ({
    BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
  }),
}))

import {
  MAX_IMAGE_UPLOAD_BYTES,
  UPLOADS_PER_HOUR,
  completeImageUpload,
  createImageUpload,
  importImageFromUrl,
} from '@/lib/server/services/admin/images'
import { UploadError } from '@/lib/server/uploads/remote-fetch'
import type { Actor } from '@/lib/server/services/admin/types'

const core: Actor = {
  userId: 'core',
  role: 'CORE',
  scopes: ['gyms:read', 'gyms:write'],
  via: 'mcp',
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

beforeEach(() => {
  vi.clearAllMocks()
  records.reserveUploads.mockResolvedValue({ ids: ['upload-1'] })
  references.findReferencedImageKeysOrThrow.mockResolvedValue(new Set())
  records.assignUploadKey.mockResolvedValue(undefined)
  records.markUploadCompleted.mockResolvedValue(true)
  r2.deleteImage.mockResolvedValue(undefined)
  r2.stripStoredImageMetadata.mockResolvedValue({ sizeBytes: 90, head: PNG })
  records.claimExpiredUploads.mockResolvedValue([])
  r2.presignSizedImageUpload.mockResolvedValue(
    'https://r2.example/put?X-Amz-Signature=x'
  )
})

describe('createImageUpload', () => {
  it('issues a presigned PUT for a 200MB image', async () => {
    const result = await createImageUpload(core, {
      target: 'sessions',
      fileName: 'poster.png',
      mimeType: 'image/png',
      sizeBytes: MAX_IMAGE_UPLOAD_BYTES,
    })
    expect(result.ok).toBe(true)
    const data = result.ok
      ? (result.data as { objectKey: string; headers: Record<string, string> })
      : null
    expect(data?.objectKey).toMatch(/^sessions\/[0-9a-f-]{36}\.png$/)
    expect(data?.headers).toEqual({
      'Content-Type': 'image/png',
      'Content-Length': String(MAX_IMAGE_UPLOAD_BYTES),
    })
    expect(r2.presignSizedImageUpload).toHaveBeenCalledWith(
      data?.objectKey,
      'image/png',
      MAX_IMAGE_UPLOAD_BYTES
    )
  })

  it('rejects files over 200MB', async () => {
    await expect(
      createImageUpload(core, {
        target: 'sessions',
        fileName: 'poster.png',
        mimeType: 'image/png',
        sizeBytes: MAX_IMAGE_UPLOAD_BYTES + 1,
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('rejects SVG and mismatched MIME types', async () => {
    await expect(
      createImageUpload(core, {
        target: 'projects',
        fileName: 'a.svg',
        mimeType: 'image/svg+xml',
        sizeBytes: 10,
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    await expect(
      createImageUpload(core, {
        target: 'projects',
        fileName: 'a.png',
        mimeType: 'image/jpeg',
        sizeBytes: 10,
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('refuses a MEMBER uploading session images', async () => {
    const member: Actor = { ...core, role: 'MEMBER' }
    await expect(
      createImageUpload(member, {
        target: 'sessions',
        fileName: 'a.png',
        mimeType: 'image/png',
        sizeBytes: 10,
      })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})

async function issued(
  actor: Actor = core,
  file = { fileName: 'poster.png', mimeType: 'image/png' }
) {
  const created = await createImageUpload(actor, {
    target: 'sessions',
    ...file,
    sizeBytes: 100,
  })
  if (!created.ok) throw new Error('upload was not issued')
  return created.data as { objectKey: string; uploadToken: string }
}

describe('completeImageUpload', () => {
  it('returns the public URL when the object is a real image', async () => {
    const upload = await issued()
    r2.headImage.mockResolvedValue({
      ContentLength: 100,
      ContentType: 'image/png',
    })
    r2.readImageHead.mockResolvedValue(PNG)
    await expect(completeImageUpload(core, upload)).resolves.toEqual({
      ok: true,
      data: {
        url: `https://cdn.example/${upload.objectKey}`,
        objectKey: upload.objectKey,
        // 메타데이터를 빼고 다시 쓴 뒤의 크기다.
        sizeBytes: 90,
        contentType: 'image/png',
      },
    })
  })

  it('rewrites the uploaded object without its metadata before handing out the URL', async () => {
    const upload = await issued()
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(PNG)
    await completeImageUpload(core, upload)
    expect(r2.stripStoredImageMetadata).toHaveBeenCalledWith(
      upload.objectKey,
      'image/png',
      MAX_IMAGE_UPLOAD_BYTES
    )
  })

  it('leaves formats that carry no strippable metadata as uploaded', async () => {
    const upload = await issued(core, {
      fileName: 'loop.gif',
      mimeType: 'image/gif',
    })
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(
      Uint8Array.from('GIF89a', (c) => c.charCodeAt(0))
    )
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: true,
      data: { sizeBytes: 100, contentType: 'image/gif' },
    })
    expect(r2.stripStoredImageMetadata).not.toHaveBeenCalled()
  })

  it.each([
    ['the rewrite fails', () => Promise.reject(new Error('R2 down'))],
    [
      'the object was swapped for another file meanwhile',
      () =>
        Promise.resolve({
          sizeBytes: 100,
          head: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        }),
    ],
  ])('deletes the object and gives no URL when %s', async (_name, rewrite) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const upload = await issued()
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(PNG)
    r2.stripStoredImageMetadata.mockImplementation(rewrite)
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: false,
      code: 'INTERNAL',
    })
    expect(r2.deleteImage).toHaveBeenCalledWith(upload.objectKey)
  })

  it('rewrites at most two uploads of one user at a time', async () => {
    const upload = await issued()
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(PNG)
    let finish = () => {}
    r2.stripStoredImageMetadata.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ sizeBytes: 90, head: PNG })
      })
    )
    const running = [
      completeImageUpload(core, upload),
      completeImageUpload(core, upload),
    ]
    await vi.waitFor(() =>
      expect(r2.stripStoredImageMetadata).toHaveBeenCalledTimes(2)
    )
    records.markUploadCompleted.mockClear()

    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    })
    // 자리가 없어 미룬 완료는 기록을 건드리지 않아 다시 시도할 수 있다.
    expect(records.markUploadCompleted).not.toHaveBeenCalled()

    finish()
    await Promise.all(running)
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: true,
    })
  })

  it('refuses keys it did not issue and never touches them', async () => {
    const upload = await issued()
    for (const input of [
      {
        objectKey: 'sessions/existing-site-image.png',
        uploadToken: upload.uploadToken,
      },
      { objectKey: upload.objectKey, uploadToken: 'forged' },
    ]) {
      await expect(completeImageUpload(core, input)).resolves.toMatchObject({
        ok: false,
        code: 'VALIDATION',
      })
    }
    expect(r2.headImage).not.toHaveBeenCalled()
    expect(r2.deleteImage).not.toHaveBeenCalled()
  })

  it('refuses an upload issued to another user', async () => {
    const upload = await issued({ ...core, userId: 'someone-else' })
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(r2.headImage).not.toHaveBeenCalled()
  })

  it('deletes the object when its bytes are not the declared image type', async () => {
    const upload = await issued()
    r2.headImage.mockResolvedValue({
      ContentLength: 100,
      ContentType: 'image/png',
    })
    r2.readImageHead.mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(r2.deleteImage).toHaveBeenCalledWith(upload.objectKey)
  })

  it('reports NOT_FOUND when nothing was uploaded', async () => {
    const upload = await issued()
    r2.headImage.mockRejectedValue(
      Object.assign(new Error('NotFound'), { name: 'NotFound' })
    )
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('rejects keys outside the upload prefixes', async () => {
    await expect(
      completeImageUpload(core, {
        objectKey: '../secrets/abc.png',
        uploadToken: 'x',
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(r2.headImage).not.toHaveBeenCalled()
  })
})

describe('importImageFromUrl', () => {
  it('streams a public image into R2', async () => {
    remote.fetchPublicImage.mockResolvedValue({
      body: new ReadableStream(),
      contentType: 'image/png',
      contentLength: 8,
    })
    r2.streamImageToR2.mockResolvedValue({ sizeBytes: 8, head: PNG })
    const result = await importImageFromUrl(core, {
      target: 'projects',
      url: 'https://example.com/a.png',
    })
    expect(result).toMatchObject({
      ok: true,
      data: { contentType: 'image/png', sizeBytes: 8 },
    })
    expect(r2.streamImageToR2).toHaveBeenCalledWith(
      expect.stringMatching(/^projects\/[0-9a-f-]{36}\.png$/),
      expect.any(ReadableStream),
      'image/png',
      MAX_IMAGE_UPLOAD_BYTES
    )
  })

  it('maps blocked URLs to a validation error', async () => {
    remote.fetchPublicImage.mockRejectedValue(
      new UploadError(
        'BLOCKED_URL',
        'The URL resolves to a non-public address.'
      )
    )
    await expect(
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://internal.test/a.png',
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(r2.streamImageToR2).not.toHaveBeenCalled()
  })

  it('answers every failed download with one code and message', async () => {
    const answers = []
    for (const error of [
      new UploadError('FETCH_FAILED', 'The host could not be resolved.'),
      new UploadError(
        'BLOCKED_URL',
        'The URL resolves to a non-public address.'
      ),
      new UploadError('FETCH_FAILED', 'The remote server answered 500.'),
      new UploadError('BLOCKED_URL', 'Only public https URLs are allowed.'),
    ]) {
      remote.fetchPublicImage.mockRejectedValueOnce(error)
      answers.push(
        await importImageFromUrl(core, {
          target: 'projects',
          url: 'https://redis/a.png',
        })
      )
    }
    expect(answers[0]).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(
      1
    )
  })

  it('logs why a download failed without the query string of the URL', async () => {
    const logged: unknown[][] = []
    const spies = (['error', 'warn'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args)
      })
    )
    const url = 'https://storage.example/a.png?X-Amz-Signature=secret'

    remote.fetchPublicImage.mockRejectedValueOnce(
      new UploadError(
        'BLOCKED_URL',
        'The URL resolves to a non-public address.'
      )
    )
    await importImageFromUrl(core, { target: 'projects', url })
    remote.fetchPublicImage.mockRejectedValueOnce(new Error('unexpected'))
    await importImageFromUrl(core, { target: 'projects', url })

    const text = JSON.stringify(logged)
    expect(text).toContain('https://storage.example/a.png')
    expect(text).toContain('non-public address')
    expect(text).not.toContain('secret')
    spies.forEach((spy) => spy.mockRestore())
  })

  it('refuses more simultaneous imports from one user than the limit', async () => {
    // 가져오기 100개를 한 요청에 담아 보내도 동시에 받는 수는 제한된다.
    const pending: Array<() => void> = []
    remote.fetchPublicImage.mockImplementation(
      () =>
        new Promise((_, reject) => {
          pending.push(() =>
            reject(new UploadError('FETCH_FAILED', 'released by the test'))
          )
        })
    )
    const calls = Array.from({ length: 10 }, () =>
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://example.com/slow.png',
      })
    )
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(remote.fetchPublicImage).toHaveBeenCalledTimes(2)

    pending.forEach((release) => release())
    const results = await Promise.all(calls)
    expect(
      results.filter((result) => !result.ok && result.code === 'RATE_LIMITED')
    ).toHaveLength(8)
    // 거절된 호출은 시간당 한도를 쓰지 않는다.
    expect(records.reserveUploads).toHaveBeenCalledTimes(2)

    // 끝난 뒤에는 다시 받을 수 있다.
    remote.fetchPublicImage.mockRejectedValue(
      new UploadError('FETCH_FAILED', 'again')
    )
    await expect(
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://example.com/slow.png',
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('reports an oversized stream without leaving an object behind', async () => {
    remote.fetchPublicImage.mockResolvedValue({
      body: new ReadableStream(),
      contentType: 'image/png',
      contentLength: null,
    })
    r2.streamImageToR2.mockRejectedValue(new Error('TOO_LARGE'))
    await expect(
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://example.com/huge.png',
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(r2.deleteImage).toHaveBeenCalled()
  })

  it('deletes an imported file whose bytes are not an image', async () => {
    remote.fetchPublicImage.mockResolvedValue({
      body: new ReadableStream(),
      contentType: 'image/png',
      contentLength: 4,
    })
    r2.streamImageToR2.mockResolvedValue({
      sizeBytes: 4,
      head: new Uint8Array([0x3c, 0x73, 0x76, 0x67]),
    })
    await expect(
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://example.com/a.png',
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(r2.deleteImage).toHaveBeenCalled()
  })
})

describe('upload limits and cleanup', () => {
  const request = {
    target: 'sessions' as const,
    fileName: 'poster.png',
    mimeType: 'image/png',
    sizeBytes: 100,
  }

  it('allows 100 uploads per user per hour', () => {
    expect(UPLOADS_PER_HOUR).toBe(100)
  })

  it('reserves a quota slot atomically before issuing a presigned upload', async () => {
    const created = await createImageUpload(core, request)
    const { objectKey } = created.ok
      ? (created.data as { objectKey: string })
      : { objectKey: '' }
    expect(records.reserveUploads).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'core',
        kind: 'presigned',
        uploads: [{ objectKey, sizeBytes: 100 }],
        limit: UPLOADS_PER_HOUR,
        byteLimit: 10 * 1024 ** 3,
      })
    )
  })

  it('rate-limits presigned uploads when no slot is left', async () => {
    records.reserveUploads.mockResolvedValue({ exceeded: 'count' })
    await expect(createImageUpload(core, request)).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      message: expect.stringContaining('100 per hour'),
    })
    expect(r2.presignSizedImageUpload).not.toHaveBeenCalled()
  })

  it('rate-limits uploads once the daily byte quota is used up', async () => {
    records.reserveUploads.mockResolvedValue({ exceeded: 'bytes' })
    await expect(createImageUpload(core, request)).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      message: expect.stringContaining('10GB per 24 hours'),
    })
    expect(r2.presignSizedImageUpload).not.toHaveBeenCalled()
  })

  it('reserves before fetching, so failed imports still count', async () => {
    records.reserveUploads.mockResolvedValue({ exceeded: 'count' })
    await expect(
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://example.com/a.png',
      })
    ).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
    expect(remote.fetchPublicImage).not.toHaveBeenCalled()

    records.reserveUploads.mockResolvedValue({ ids: ['upload-2'] })
    remote.fetchPublicImage.mockRejectedValue(
      new UploadError(
        'BLOCKED_URL',
        'The URL resolves to a non-public address.'
      )
    )
    await importImageFromUrl(core, {
      target: 'projects',
      url: 'https://internal.test/a.png',
    })
    expect(records.reserveUploads).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'import',
        uploads: [{ objectKey: null, sizeBytes: null }],
      })
    )
    expect(records.markUploadRejected).toHaveBeenCalledWith({ id: 'upload-2' })
  })

  it('keeps rejected uploads counted instead of forgetting them', async () => {
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(new Uint8Array([0x25, 0x50]))
    const bad = await issued()
    await completeImageUpload(core, bad)
    expect(r2.deleteImage).toHaveBeenCalledWith(bad.objectKey)
    // 업로드 URL이 아직 살아 있어 닫지 않는다. 정리가 다시 지운 뒤에 닫는다.
    expect(records.markUploadRejected).not.toHaveBeenCalled()
    expect(records.expireUploadNow).toHaveBeenCalledWith({
      objectKey: bad.objectKey,
    })
  })

  it('leaves a rejected upload to cleanup when deleting its object fails', async () => {
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(new Uint8Array([0x25, 0x50]))
    r2.deleteImage.mockRejectedValue(new Error('R2 timeout'))
    const bad = await issued()
    await completeImageUpload(core, bad)
    // 거절로 표시하면 정리 대상에서 빠져 객체가 영구히 남는다.
    expect(records.markUploadRejected).not.toHaveBeenCalled()
    expect(records.expireUploadNow).toHaveBeenCalledWith({
      objectKey: bad.objectKey,
    })
  })

  it('does not hand out a URL for an upload cleanup already claimed', async () => {
    r2.headImage.mockResolvedValue({ ContentLength: 100 })
    r2.readImageHead.mockResolvedValue(PNG)
    records.markUploadCompleted.mockResolvedValue(false)
    const upload = await issued()
    await expect(completeImageUpload(core, upload)).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('removes a cleanup record only after its object is deleted', async () => {
    const createdAt = new Date(Date.now() - 2 * 60 * 60 * 1000)
    records.claimExpiredUploads.mockResolvedValue([
      { id: 'a', objectKey: 'sessions/old.png', createdAt },
      { id: 'b', objectKey: null, createdAt },
      { id: 'c', objectKey: 'projects/old.png', createdAt },
    ])
    r2.deleteImage.mockImplementation(async (key: string) => {
      if (key === 'sessions/old.png') throw new Error('R2 timeout')
    })
    await createImageUpload(core, request)
    // 응답을 늦추지 않도록 요청 안에서는 정리하지 않는다.
    expect(records.claimExpiredUploads).not.toHaveBeenCalled()
    await runCleanup()
    expect(records.finishUploadCleanup).not.toHaveBeenCalledWith('a')
    expect(records.finishUploadCleanup).toHaveBeenCalledWith('b')
    expect(records.finishUploadCleanup).toHaveBeenCalledWith('c')
  })

  it('keeps the object of an expired upload that a saved row uses', async () => {
    const createdAt = new Date(Date.now() - 2 * 60 * 60 * 1000)
    records.claimExpiredUploads.mockResolvedValue([
      { id: 'a', objectKey: 'sessions/used.png', createdAt },
      { id: 'b', objectKey: 'sessions/unused.png', createdAt },
    ])
    references.findReferencedImageKeysOrThrow.mockResolvedValue(
      new Set(['sessions/used.png'])
    )
    // 쓰이는 객체는 이미지일 때만 남긴다(image-copy-on-save.test.ts).
    r2.headImage.mockResolvedValue({ ContentLength: 100, ETag: '"e"' })
    r2.readImageHead.mockResolvedValue(PNG)
    await createImageUpload(core, request)
    await runCleanup()
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(
      'sessions/unused.png'
    )
    expect(records.finishUploadCleanup).toHaveBeenCalledWith('a')
    expect(records.finishUploadCleanup).toHaveBeenCalledWith('b')
  })

  it('leaves every claimed record open when the reference check fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    records.claimExpiredUploads.mockResolvedValue([
      { id: 'a', objectKey: 'sessions/old.png', createdAt: new Date() },
      { id: 'b', objectKey: null, createdAt: new Date() },
    ])
    references.findReferencedImageKeysOrThrow.mockRejectedValue(
      new Error('db down')
    )
    await createImageUpload(core, request)
    await runCleanup()
    expect(r2.deleteImage).not.toHaveBeenCalled()
    expect(records.finishUploadCleanup).not.toHaveBeenCalled()
  })

  it('cancels an unconsumed download when the import cannot proceed', async () => {
    const cancel = vi.fn(async () => undefined)
    remote.fetchPublicImage.mockResolvedValue({
      body: { cancel } as unknown as ReadableStream,
      contentType: 'image/png',
      contentLength: 8,
    })
    records.assignUploadKey.mockRejectedValue(new Error('db down'))
    await expect(
      importImageFromUrl(core, {
        target: 'projects',
        url: 'https://example.com/a.png',
      })
    ).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
    expect(cancel).toHaveBeenCalled()
    expect(r2.streamImageToR2).not.toHaveBeenCalled()
  })

  it('marks a finished import completed', async () => {
    remote.fetchPublicImage.mockResolvedValue({
      body: new ReadableStream(),
      contentType: 'image/png',
      contentLength: 8,
    })
    r2.streamImageToR2.mockResolvedValue({ sizeBytes: 8, head: PNG })
    await importImageFromUrl(core, {
      target: 'projects',
      url: 'https://example.com/a.png',
    })
    expect(records.assignUploadKey).toHaveBeenCalledWith(
      'upload-1',
      expect.stringMatching(/^projects\//)
    )
    // 가져오기는 받은 뒤에야 크기를 알므로 완료할 때 적는다.
    expect(records.markUploadCompleted).toHaveBeenCalledWith(
      expect.stringMatching(/^projects\//),
      8
    )
  })
})
