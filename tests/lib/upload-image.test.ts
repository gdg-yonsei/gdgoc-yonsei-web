import { beforeEach, describe, expect, it, vi } from 'vitest'
import '@/tests/helpers/blob-stream'
import {
  uploadMultipleImages,
  uploadProfileImage,
  uploadSingleImage,
} from '@/lib/upload-image'

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))
const segment = (marker: number, body: Uint8Array) =>
  new Uint8Array([0xff, marker, 0, body.length + 2, ...body])
const SCAN = new Uint8Array([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])
const CLEAN_JPEG = new Uint8Array([0xff, 0xd8, ...SCAN])
// 휴대폰 사진처럼 EXIF에 위치가 든 JPEG.
const PHONE_JPEG = new Uint8Array([
  0xff,
  0xd8,
  ...segment(0xe1, ascii('Exif\0\0II*\0GPS:37.5665N,126.9780E')),
  ...SCAN,
])

const photo = (name = 'photo.jpg') =>
  new File([PHONE_JPEG], name, { type: 'image/jpeg' })

const presigned = (fileName: string, contentType = 'image/jpeg') => ({
  uploadUrl: `https://upload.example/${fileName}`,
  fileName,
  contentType,
})
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

/** n번째 fetch 호출의 요청 본문. */
function sentBody(call: number) {
  return vi.mocked(fetch).mock.calls[call]![1]!.body
}
async function bytesOf(body: unknown) {
  expect(body).toBeInstanceOf(File)
  return new Uint8Array(await (body as File).arrayBuffer())
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_IMAGE_URL = 'https://cdn.example/'
  vi.stubGlobal('fetch', vi.fn())
})

describe('uploads strip metadata before the file leaves the browser', () => {
  it('uploads a photo without its EXIF and declares the size it actually sends', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(presigned('projects/a.jpg')))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

    await expect(
      uploadSingleImage('/api/admin/projects/main-image', photo())
    ).resolves.toBe('https://cdn.example/projects/a.jpg')

    // 서명에 크기가 들어가므로 선언한 크기와 올리는 크기가 같아야 한다.
    expect(JSON.parse(sentBody(0) as string)).toEqual({
      fileName: 'photo.jpg',
      type: 'image/jpeg',
      size: CLEAN_JPEG.length,
    })
    const sent = sentBody(1) as File
    expect(await bytesOf(sent)).toEqual(CLEAN_JPEG)
    expect(sent.name).toBe('photo.jpg')
    expect(sent.type).toBe('image/jpeg')
  })

  it('strips profile images', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(json(presigned('users/a.jpg')))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

    await uploadProfileImage('member-1', photo())

    expect(JSON.parse(sentBody(0) as string)).toMatchObject({
      memberId: 'member-1',
      size: CLEAN_JPEG.length,
    })
    expect(await bytesOf(sentBody(1))).toEqual(CLEAN_JPEG)
  })

  it('strips every image of a multiple upload', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        json({
          uploadUrls: [
            presigned('projects/1.jpg'),
            presigned('projects/2.jpg'),
          ],
        })
      )
      .mockResolvedValue(new Response(null, { status: 200 }))

    await uploadMultipleImages('/api/admin/projects/content-image', [
      photo('1.jpg'),
      photo('2.jpg'),
    ])

    expect(JSON.parse(sentBody(0) as string)).toEqual({
      images: [
        { fileName: '1.jpg', type: 'image/jpeg', size: CLEAN_JPEG.length },
        { fileName: '2.jpg', type: 'image/jpeg', size: CLEAN_JPEG.length },
      ],
    })
    expect(await bytesOf(sentBody(1))).toEqual(CLEAN_JPEG)
    expect(await bytesOf(sentBody(2))).toEqual(CLEAN_JPEG)
  })

  // 한 장이 200MB까지라 여러 장을 함께 읽으면 브라우저 탭의 메모리가 모자랄 수 있다.
  it('reads the images of a multiple upload one at a time', async () => {
    vi.mocked(fetch)
      .mockReset()
      .mockResolvedValueOnce(
        json({ uploadUrls: ['1', '2', '3'].map((name) => presigned(name)) })
      )
      .mockImplementation(async () => new Response(null, { status: 200 }))
    let reading = 0
    let mostAtOnce = 0
    const tracked = (name: string) => {
      const file = photo(name)
      file.stream = () =>
        new ReadableStream({
          start() {
            reading += 1
            mostAtOnce = Math.max(mostAtOnce, reading)
          },
          async pull(controller) {
            await new Promise((resolve) => setTimeout(resolve, 1))
            controller.enqueue(PHONE_JPEG)
            controller.close()
            reading -= 1
          },
        })
      return file
    }

    await uploadMultipleImages('/api/admin/projects/content-image', [
      tracked('1.jpg'),
      tracked('2.jpg'),
      tracked('3.jpg'),
    ])

    expect(mostAtOnce).toBe(1)
  })

  it('sends a file with nothing to remove as it is', async () => {
    const clean = new File([CLEAN_JPEG], 'clean.jpg', { type: 'image/jpeg' })
    const gif = new File([ascii('GIF89a-frames')], 'loop.gif', {
      type: 'image/gif',
    })
    for (const file of [clean, gif]) {
      vi.mocked(fetch)
        .mockReset()
        .mockResolvedValueOnce(json(presigned('projects/a', file.type)))
        .mockResolvedValueOnce(new Response(null, { status: 200 }))
      await uploadSingleImage('/api/admin/projects/main-image', file)
      expect(sentBody(1)).toBe(file)
    }
  })
})

// 저장은 됐는데 응답만 잃을 수 있다. 새 주소에 다시 올리면 같은 사진이 두 번 저장된다.
describe('uploading a file again', () => {
  const failOnce = async (put: Response | Error) => {
    const file = photo()
    vi.mocked(fetch).mockResolvedValueOnce(json(presigned('projects/a.jpg')))
    if (put instanceof Error) vi.mocked(fetch).mockRejectedValueOnce(put)
    else vi.mocked(fetch).mockResolvedValueOnce(put)
    await expect(
      uploadSingleImage('/api/admin/projects/main-image', file)
    ).rejects.toThrow()
    vi.mocked(fetch).mockClear()
    return file
  }
  const urls = () => vi.mocked(fetch).mock.calls.map(([url]) => url)
  const accept = (fileName: string) =>
    vi
      .mocked(fetch)
      .mockResolvedValueOnce(json(presigned(fileName)))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))

  it('reuses the address when the storage never answered', async () => {
    const file = await failOnce(new TypeError('network'))
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 200 }))
    await expect(
      uploadSingleImage('/api/admin/projects/main-image', file)
    ).resolves.toBe('https://cdn.example/projects/a.jpg')
    expect(urls()).toEqual(['https://upload.example/projects/a.jpg'])

    // 끝난 뒤 같은 파일을 또 고르면 새로 올린다.
    vi.mocked(fetch).mockClear()
    accept('projects/b.jpg')
    await uploadSingleImage('/api/admin/projects/main-image', file)
    expect(urls()).toHaveLength(2)
  })

  it('asks for a new address when the storage refused the file', async () => {
    const file = await failOnce(new Response(null, { status: 403 }))
    accept('projects/b.jpg')
    await expect(
      uploadSingleImage('/api/admin/projects/main-image', file)
    ).resolves.toBe('https://cdn.example/projects/b.jpg')
  })

  it('never reuses an address for another target or after it expired', async () => {
    const other = await failOnce(new TypeError('network'))
    accept('users/b.jpg')
    await expect(uploadProfileImage('member-1', other)).resolves.toBe(
      'https://cdn.example/users/b.jpg'
    )

    const late = await failOnce(new TypeError('network'))
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60 * 1000)
    accept('projects/c.jpg')
    await expect(
      uploadSingleImage('/api/admin/projects/main-image', late)
    ).resolves.toBe('https://cdn.example/projects/c.jpg')
    vi.restoreAllMocks()
  })
})
