// 손으로 만든 조각이 아니라 실제 인코더(sharp)가 만든 파일로 확인한다: 메타데이터가 사라지고,
// 픽셀·방향·색 프로파일·애니메이션 프레임이 그대로이며, 결과를 다시 디코딩할 수 있어야 한다.
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { stripImageMetadata } from '@/lib/image-metadata'

const exif = {
  IFD0: { Make: 'SecretPhone' },
  IFD3: {
    GPSLatitudeRef: 'N',
    GPSLatitude: '37/1 33/1 59/1',
    GPSLongitudeRef: 'E',
    GPSLongitude: '126/1 58/1 40/1',
  },
}
const XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="Jane Doe"/></rdf:RDF></x:xmpmeta>'

const still = () =>
  sharp({
    create: {
      width: 64,
      height: 32,
      channels: 3,
      background: { r: 200, g: 30, b: 30 },
    },
  })
    .withExif(exif)
    .withXmp(XMP)
    .withIccProfile('srgb')
const animated = () =>
  sharp(
    Buffer.concat(
      [0, 100, 200].map((shade) => Buffer.alloc(16 * 16 * 3, shade))
    ),
    { raw: { width: 16, height: 48, channels: 3, pageHeight: 16 } }
  )
    .withExif(exif)
    .withXmp(XMP)

async function strip(image: Buffer) {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < image.length; at += 1000) {
        controller.enqueue(new Uint8Array(image.subarray(at, at + 1000)))
      }
      controller.close()
    },
  })
  return Buffer.from(
    await new Response(stripImageMetadata(source)).arrayBuffer()
  )
}

const pixels = (image: Buffer) =>
  sharp(image, { animated: true }).raw().toBuffer()
const metadata = (image: Buffer) => sharp(image, { animated: true }).metadata()

describe('stripImageMetadata on real encoder output', () => {
  it.each([
    ['JPEG', () => still().withMetadata({ orientation: 6 }).jpeg(), 6, 1],
    [
      'progressive JPEG',
      () =>
        still().withMetadata({ orientation: 3 }).jpeg({ progressive: true }),
      3,
      1,
    ],
    ['PNG', () => still().withMetadata({ orientation: 8 }).png(), 8, 1],
    ['WebP', () => still().withMetadata({ orientation: 6 }).webp(), 6, 1],
    [
      'animated WebP',
      () => animated().withMetadata({ orientation: 6 }).webp({ loop: 0 }),
      6,
      3,
    ],
    // AVIF의 방향은 EXIF가 아니라 irot·imir 속성이라 EXIF를 비워도 남는다.
    ['AVIF', () => still().avif(), undefined, 1],
  ])('%s', async (_name, encode, orientation, frames) => {
    const original = await encode().toBuffer()
    const clean = await strip(original)
    const [before, after] = await Promise.all([
      metadata(original),
      metadata(clean),
    ])

    // 원본에는 실제로 메타데이터가 들어 있다(PNG의 XMP는 압축돼 있어 디코더로 읽는다).
    expect(before.exif?.includes('SecretPhone')).toBe(true)
    expect(before.xmp?.includes('Jane Doe')).toBe(true)

    expect(after.exif?.includes('SecretPhone') ?? false).toBe(false)
    expect(after.xmp?.includes('Jane Doe') ?? false).toBe(false)
    for (const secret of ['SecretPhone', 'Jane Doe', 'GPS', 'xmpmeta']) {
      expect(clean.includes(secret)).toBe(false)
    }
    expect(await pixels(clean)).toEqual(await pixels(original))
    expect(after.orientation).toBe(orientation)
    expect(after.pages ?? 1).toBe(frames)
    expect(after.icc).toEqual(before.icc)
    expect(after.width).toBe(before.width)
  })

  // 이미 올라간 객체를 훑는 정리(images/maintenance.ts)는 뺀 결과가 원본과 다를 때만 다시 쓴다.
  // 한 번 뺀 파일을 다시 처리해도 바뀌지 않아야 두 번 돌려도 같은 객체를 또 쓰지 않는다.
  it.each([
    ['JPEG', () => still().withMetadata({ orientation: 6 }).jpeg()],
    ['JPEG without an orientation', () => still().jpeg()],
    ['PNG', () => still().withMetadata({ orientation: 8 }).png()],
    ['WebP', () => still().withMetadata({ orientation: 6 }).webp()],
    ['animated WebP', () => animated().webp({ loop: 0 })],
    ['AVIF', () => still().avif()],
  ])(
    'changes nothing when %s is stripped a second time',
    async (_name, encode) => {
      const original = await encode().toBuffer()
      const once = await strip(original)

      expect(once.equals(original)).toBe(false)
      expect((await strip(once)).equals(once)).toBe(true)
    }
  )

  it('leaves an animated GIF byte for byte the same', async () => {
    const gif = await animated().gif().toBuffer()
    expect(await strip(gif)).toEqual(gif)
    expect((await metadata(gif)).pages).toBe(3)
  })
})
