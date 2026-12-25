import { beforeEach, describe, expect, it, vi } from 'vitest'

const r2 = vi.hoisted(() => ({
  headImage: vi.fn(),
  readImageHead: vi.fn(),
  copyImage: vi.fn(),
  isPreconditionFailed: (error: unknown) =>
    (error as { name?: string }).name === 'PreconditionFailed',
}))
vi.mock('@/lib/server/storage/r2', () => r2)
// 업로드 기록과 정리의 관계는 upload-lifecycle.test.ts가, 복사한 뒤 원본이 바뀌는 경우는
// image-copy-on-save.test.ts가 실제 DB와 메모리 버킷으로 검증한다.
const records = vi.hoisted(() => ({
  holdUploadsForSave: vi.fn(),
  recordImageCopies: vi.fn(),
}))
vi.mock('@/lib/server/uploads/upload-records', () => records)
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))

import {
  COPIES_PER_HOUR,
  verifyUploadedImages,
} from '@/lib/server/services/admin/images/verify'
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/upload-limits'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00])
const url = (key: string) => `https://cdn.example/${key}`

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  r2.headImage.mockResolvedValue({ ContentLength: 100, ETag: '"checked"' })
  r2.readImageHead.mockResolvedValue(PNG)
  r2.copyImage.mockResolvedValue(undefined)
  records.holdUploadsForSave.mockResolvedValue([])
})

describe('verifyUploadedImages', () => {
  it('accepts a new URL whose object is an image and copies exactly what it checked', async () => {
    const stored = await verifyUploadedImages(
      [url('projects/a.png')],
      [],
      'projects'
    )
    if (!stored.ok) throw new Error(stored.code)
    const copyKey = stored.data
      .get(url('projects/a.png'))!
      .slice('https://cdn.example/'.length)

    expect(copyKey).toMatch(/^projects\/[0-9a-f-]{36}\.png$/)
    expect(r2.headImage).toHaveBeenCalledWith('projects/a.png')
    // 헤더에서 본 ETag의 내용만 읽고, 그 내용만 복사한다.
    expect(r2.readImageHead).toHaveBeenCalledWith('projects/a.png', '"checked"')
    expect(r2.copyImage).toHaveBeenCalledExactlyOnceWith(
      'projects/a.png',
      copyKey,
      { etag: '"checked"', contentType: 'image/png' }
    )
    // 복사하기 전에 복사본을 기록해, 저장되지 않으면 만료 정리가 지운다.
    expect(records.recordImageCopies).toHaveBeenCalledWith(
      [copyKey],
      expect.any(Date)
    )
    expect(records.recordImageCopies.mock.invocationCallOrder[0]).toBeLessThan(
      r2.copyImage.mock.invocationCallOrder[0]!
    )
  })

  // 복사본은 업로드 한도에 세지 않는다. 실패하는 저장을 되풀이하면 버킷이 계속 찬다.
  it('stops copying one upload over and over', async () => {
    const save = (key: string) =>
      verifyUploadedImages([url(key)], [], 'projects')
    for (let index = 0; index < COPIES_PER_HOUR; index += 1) {
      await expect(save('projects/again.png')).resolves.toMatchObject({
        ok: true,
      })
    }
    r2.copyImage.mockClear()
    await expect(save('projects/again.png')).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    })
    expect(r2.copyImage).not.toHaveBeenCalled()
    await expect(save('projects/other.png')).resolves.toMatchObject({
      ok: true,
    })
  })

  it('refuses the image when R2 says the object changed before the copy', async () => {
    r2.copyImage.mockRejectedValue(
      Object.assign(new Error('PreconditionFailed'), {
        name: 'PreconditionFailed',
      })
    )
    await expect(
      verifyUploadedImages([url('projects/a.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('refuses the image when the copy does not hold the checked image', async () => {
    // 원본은 PNG로 확인됐지만 복사된 내용은 다르다(ETag가 내용을 보장하지 못한 경우).
    r2.readImageHead.mockResolvedValueOnce(PNG).mockResolvedValueOnce(EXE)
    await expect(
      verifyUploadedImages([url('projects/a.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('refuses a made-up URL with no object behind it', async () => {
    r2.headImage.mockRejectedValue(
      Object.assign(new Error('NotFound'), { name: 'NotFound' })
    )
    await expect(
      verifyUploadedImages([url('projects/made-up.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('refuses an object whose bytes are not an image', async () => {
    // 브라우저 업로드는 선언한 형식만 서명에 묶이고 내용은 아무 바이트나 올릴 수 있다.
    r2.readImageHead.mockResolvedValue(EXE)
    await expect(
      verifyUploadedImages([url('projects/installer.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  // 웹에서 받은 사진은 이름이 .jpg여도 내용이 PNG나 WebP인 경우가 흔하다. 브라우저는 정상으로 그린다.
  it('accepts a real image whose extension names another image type', async () => {
    const stored = await verifyUploadedImages(
      [url('projects/photo.jpg')],
      [],
      'projects'
    )
    if (!stored.ok) throw new Error(stored.code)
    // 복사본은 실제 형식의 확장자와 Content-Type을 쓴다.
    expect(stored.data.get(url('projects/photo.jpg'))).toMatch(/\.png$/)
    expect(r2.copyImage).toHaveBeenCalledWith(
      'projects/photo.jpg',
      expect.any(String),
      expect.objectContaining({ contentType: 'image/png' })
    )
  })

  // 일부 S3 호환 저장소는 SDK의 전송 방식 표시(aws-chunked)를 객체에 그대로 남긴다.
  it('ignores the transfer marker that the SDK leaves in Content-Encoding', async () => {
    r2.headImage.mockResolvedValue({
      ContentLength: 100,
      ContentEncoding: 'aws-chunked',
      ETag: '"checked"',
    })
    await expect(
      verifyUploadedImages([url('projects/a.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: true })
  })

  it.each([
    ['is empty', { ContentLength: 0 }],
    ['is over the size limit', { ContentLength: MAX_IMAGE_UPLOAD_BYTES + 1 }],
    [
      'is stored as a named download',
      {
        ContentLength: 100,
        ContentDisposition: 'attachment; filename="GDGoC-Setup.exe"',
      },
    ],
    [
      'is stored with a content encoding',
      { ContentLength: 100, ContentEncoding: 'gzip' },
    ],
  ])('refuses an object that %s', async (_name, head) => {
    r2.headImage.mockResolvedValue({ ...head, ETag: '"checked"' })
    await expect(
      verifyUploadedImages([url('sessions/a.png')], [], 'sessions')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(r2.copyImage).not.toHaveBeenCalled()
  })

  it('does not read R2 for values already on the row, static images or empty values', async () => {
    await expect(
      verifyUploadedImages(
        [url('projects/kept.png'), '/project-default.png', null, 'legacy/key'],
        [url('projects/kept.png'), 'legacy/key'],
        'projects'
      )
    ).resolves.toEqual({ ok: true, data: new Map() })
    expect(r2.headImage).not.toHaveBeenCalled()
    expect(r2.copyImage).not.toHaveBeenCalled()
  })

  it('checks and copies a repeated URL once', async () => {
    await verifyUploadedImages(
      [url('projects/a.png'), url('projects/a.png')],
      [],
      'projects'
    )
    expect(r2.headImage).toHaveBeenCalledTimes(1)
    expect(r2.copyImage).toHaveBeenCalledTimes(1)
  })

  it('fails closed without blaming the image when R2 cannot be read', async () => {
    r2.headImage.mockRejectedValue(new Error('R2 timeout'))
    await expect(
      verifyUploadedImages([url('projects/a.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
  })
})
