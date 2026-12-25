import { beforeEach, describe, expect, it, vi } from 'vitest'

const r2 = vi.hoisted(() => ({
  headImage: vi.fn(),
  readImageHead: vi.fn(),
}))
vi.mock('@/lib/server/storage/r2', () => r2)
// 업로드 기록과 정리의 관계는 upload-lifecycle.test.ts가 실제 DB로 검증한다.
const records = vi.hoisted(() => ({ holdUploadsForSave: vi.fn() }))
vi.mock('@/lib/server/uploads/upload-records', () => records)
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))

import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/upload-limits'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00])
const url = (key: string) => `https://cdn.example/${key}`

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  r2.headImage.mockResolvedValue({ ContentLength: 100 })
  r2.readImageHead.mockResolvedValue(PNG)
  records.holdUploadsForSave.mockResolvedValue([])
})

describe('verifyUploadedImages', () => {
  it('accepts a new URL whose object is an image', async () => {
    await expect(
      verifyUploadedImages([url('projects/a.png')], [], 'projects')
    ).resolves.toEqual({ ok: true, data: undefined })
    expect(r2.headImage).toHaveBeenCalledWith('projects/a.png')
    expect(r2.readImageHead).toHaveBeenCalledWith('projects/a.png')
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
    await expect(
      verifyUploadedImages([url('projects/photo.jpg')], [], 'projects')
    ).resolves.toMatchObject({ ok: true })
  })

  // 일부 S3 호환 저장소는 SDK의 전송 방식 표시(aws-chunked)를 객체에 그대로 남긴다.
  it('ignores the transfer marker that the SDK leaves in Content-Encoding', async () => {
    r2.headImage.mockResolvedValue({
      ContentLength: 100,
      ContentEncoding: 'aws-chunked',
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
    r2.headImage.mockResolvedValue(head)
    await expect(
      verifyUploadedImages([url('sessions/a.png')], [], 'sessions')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('does not read R2 for values already on the row, static images or empty values', async () => {
    await expect(
      verifyUploadedImages(
        [url('projects/kept.png'), '/project-default.png', null, 'legacy/key'],
        [url('projects/kept.png'), 'legacy/key'],
        'projects'
      )
    ).resolves.toMatchObject({ ok: true })
    expect(r2.headImage).not.toHaveBeenCalled()
  })

  it('checks a repeated URL once', async () => {
    await verifyUploadedImages(
      [url('projects/a.png'), url('projects/a.png')],
      [],
      'projects'
    )
    expect(r2.headImage).toHaveBeenCalledTimes(1)
  })

  it('fails closed without blaming the image when R2 cannot be read', async () => {
    r2.headImage.mockRejectedValue(new Error('R2 timeout'))
    await expect(
      verifyUploadedImages([url('projects/a.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
  })
})
