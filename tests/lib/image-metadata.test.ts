import { describe, expect, it } from 'vitest'
import { stripImageMetadata } from '@/lib/image-metadata'

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}
const u16be = (n: number) => Uint8Array.of(n >> 8, n & 0xff)
const u32be = (n: number) =>
  Uint8Array.of(n >>> 24, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff)
const u32le = (n: number) =>
  Uint8Array.of(n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, n >>> 24)
const includes = (haystack: Uint8Array, needle: string) =>
  Buffer.from(haystack).includes(Buffer.from(needle, 'latin1'))

/** IFD0에 방향과 GPS 위치(지어낸 좌표 문자열)가 든 EXIF TIFF. */
function exifTiff(orientation: number | null, bigEndian = false) {
  const u16 = (n: number) =>
    bigEndian ? u16be(n) : Uint8Array.of(n & 0xff, n >> 8)
  const u32 = (n: number) => (bigEndian ? u32be(n) : u32le(n))
  const entries = [
    // Make(0x010f, ASCII) → 뒤쪽 데이터
    concat(u16(0x010f), u16(2), u32(12), u32(200)),
    ...(orientation === null
      ? []
      : [concat(u16(0x0112), u16(3), u32(1), u16(orientation), u16(0))]),
    // GPS IFD 포인터(0x8825)
    concat(u16(0x8825), u16(4), u32(1), u32(220)),
  ]
  const head = concat(
    ascii(bigEndian ? 'MM' : 'II'),
    u16(42),
    u32(8),
    u16(entries.length),
    ...entries,
    u32(0)
  )
  const tiff = new Uint8Array(260)
  tiff.set(head)
  tiff.set(ascii('SecretPhone'), 200)
  tiff.set(ascii('GPS:37.5665N,126.9780E'), 220)
  return tiff
}

const segment = (marker: number, body: Uint8Array) =>
  concat(Uint8Array.of(0xff, marker), u16be(body.length + 2), body)

const JFIF = segment(0xe0, concat(ascii('JFIF\0'), new Uint8Array(9)))
const ICC = segment(0xe2, concat(ascii('ICC_PROFILE\0'), ascii('icc-data')))
const ADOBE = segment(0xee, concat(ascii('Adobe'), new Uint8Array(7)))
const DQT = segment(0xdb, new Uint8Array(65))
// 스캔 데이터에는 0xFF 0x00(바이트 스터핑)과 메타데이터처럼 보이는 바이트가 섞여 있을 수 있다.
const SCAN = concat(
  Uint8Array.of(0xff, 0xda),
  u16be(8),
  new Uint8Array(6),
  Uint8Array.of(1, 2, 0xff, 0x00, 3, 0xff, 0xe1, 0x00, 4),
  ascii('pixels'),
  Uint8Array.of(0xff, 0xd9)
)

function jpeg(...metadata: Uint8Array[]) {
  return concat(
    Uint8Array.of(0xff, 0xd8),
    JFIF,
    ...metadata,
    ICC,
    ADOBE,
    DQT,
    SCAN
  )
}
const exifSegment = (orientation: number | null, bigEndian = false) =>
  segment(0xe1, concat(ascii('Exif\0\0'), exifTiff(orientation, bigEndian)))
const XMP = segment(
  0xe1,
  ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS-in-xmp</x:xmpmeta>')
)
const IPTC = segment(0xed, ascii('Photoshop 3.0\x008BIM-iptc-city'))
const COMMENT = segment(0xfe, ascii('shot at home'))

/** 스트림으로 흘려 넣고 결과를 모은다. chunkSize로 조각 경계를 바꿔 가며 확인한다. */
async function strip(bytes: Uint8Array, chunkSize = bytes.length) {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += chunkSize) {
        controller.enqueue(bytes.slice(i, i + chunkSize))
      }
      controller.close()
    },
  })
  return new Uint8Array(
    await new Response(stripImageMetadata(source)).arrayBuffer()
  )
}

/** 결과 JPEG의 EXIF에서 방향 값을 읽는다(없으면 null). 다른 태그가 남아 있으면 실패시킨다. */
function jpegOrientation(bytes: Uint8Array): number | null {
  const at = Buffer.from(bytes).indexOf(Buffer.from('Exif\0\0', 'latin1'))
  if (at < 0) return null
  const tiff = bytes.subarray(at + 6)
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const little = tiff[0] === 0x49
  const ifd = view.getUint32(4, little)
  expect(view.getUint16(ifd, little)).toBe(1)
  expect(view.getUint16(ifd + 2, little)).toBe(0x0112)
  return view.getUint16(ifd + 10, little)
}

describe('stripImageMetadata: JPEG', () => {
  const plain = jpeg()

  it('removes EXIF, XMP, IPTC and comments and leaves the picture untouched', async () => {
    const dirty = jpeg(exifSegment(1), XMP, IPTC, COMMENT)
    const clean = await strip(dirty)
    // 방향이 기본값(1)이면 EXIF를 남길 필요가 없어, 메타데이터가 없는 파일과 똑같아진다.
    expect(clean).toEqual(plain)
    for (const secret of ['GPS', 'SecretPhone', 'xmpmeta', 'iptc', 'home']) {
      expect(includes(clean, secret)).toBe(false)
    }
  })

  it.each([
    [6, false],
    [3, true],
    [8, false],
  ])(
    'keeps orientation %i and nothing else of the EXIF',
    async (orientation, bigEndian) => {
      const clean = await strip(jpeg(exifSegment(orientation, bigEndian), XMP))
      expect(jpegOrientation(clean)).toBe(orientation)
      expect(includes(clean, 'GPS')).toBe(false)
      expect(includes(clean, 'SecretPhone')).toBe(false)
      // EXIF 조각만 작아지고 나머지 바이트는 그대로다.
      expect(clean.length).toBe(plain.length + 36)
      expect(clean.subarray(clean.length - SCAN.length)).toEqual(SCAN)
    }
  )

  it('gives the same result however the stream is cut into chunks', async () => {
    const dirty = jpeg(exifSegment(6), XMP, IPTC, COMMENT)
    const whole = await strip(dirty)
    for (const chunkSize of [1, 2, 3, 7, 64, 1000]) {
      expect(await strip(dirty, chunkSize)).toEqual(whole)
    }
  })

  it('leaves a file without metadata byte for byte the same', async () => {
    expect(await strip(plain)).toEqual(plain)
    expect(await strip(plain, 5)).toEqual(plain)
  })

  it('passes a truncated or odd file through instead of failing', async () => {
    const cut = jpeg(exifSegment(6)).subarray(0, 40)
    expect((await strip(cut)).length).toBeLessThanOrEqual(cut.length)
    const odd = concat(Uint8Array.of(0xff, 0xd8), ascii('not really a jpeg'))
    expect(await strip(odd)).toEqual(odd)
  })
})

const PNG_SIGNATURE = Uint8Array.of(
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a
)
// CRC 값은 검사하지 않는 테스트용 청크(새로 만드는 eXIf 청크의 CRC는 따로 확인한다).
const chunk = (type: string, body: Uint8Array) =>
  concat(u32be(body.length), ascii(type), body, u32be(0xdeadbeef))
const IHDR = chunk('IHDR', new Uint8Array(13))
const IEND = chunk('IEND', new Uint8Array(0))
// APNG: 애니메이션 제어·프레임 청크가 그대로 남아야 한다.
const FRAMES = concat(
  chunk('acTL', new Uint8Array(8)),
  chunk('fcTL', new Uint8Array(26)),
  chunk('IDAT', ascii('frame-0-pixels')),
  chunk('fcTL', new Uint8Array(26)),
  chunk('fdAT', ascii('frame-1-pixels'))
)

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

describe('stripImageMetadata: PNG', () => {
  const plain = concat(
    PNG_SIGNATURE,
    IHDR,
    chunk('iCCP', ascii('icc')),
    FRAMES,
    IEND
  )

  it('removes text, time and EXIF chunks and keeps every frame of an animation', async () => {
    const dirty = concat(
      PNG_SIGNATURE,
      IHDR,
      chunk('tEXt', ascii('Author\0Jane Doe')),
      chunk('iCCP', ascii('icc')),
      chunk(
        'iTXt',
        ascii('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta>GPS</x:xmpmeta>')
      ),
      chunk('zTXt', ascii('Raw profile type exif\0\0compressed')),
      chunk('tIME', new Uint8Array(7)),
      chunk('eXIf', exifTiff(1)),
      FRAMES,
      IEND,
      // IEND 뒤에 덧붙은 데이터(잘라 낸 원본 조각 등)도 버린다.
      ascii('trailing-leftovers')
    )
    for (const chunkSize of [dirty.length, 1, 9, 50]) {
      expect(await strip(dirty, chunkSize)).toEqual(plain)
    }
  })

  it('keeps only the orientation of an eXIf chunk, with a valid CRC', async () => {
    const clean = await strip(
      concat(PNG_SIGNATURE, IHDR, chunk('eXIf', exifTiff(6)), FRAMES, IEND)
    )
    expect(includes(clean, 'GPS')).toBe(false)
    const at = Buffer.from(clean).indexOf(Buffer.from('eXIf', 'latin1'))
    const length = new DataView(clean.buffer).getUint32(at - 4)
    expect(length).toBe(26)
    const tiff = clean.subarray(at + 4, at + 4 + length)
    expect(new DataView(tiff.buffer, tiff.byteOffset).getUint16(18, true)).toBe(
      6
    )
    expect(new DataView(clean.buffer).getUint32(at + 4 + length)).toBe(
      crc32(clean.subarray(at, at + 4 + length))
    )
  })

  it('leaves a file without metadata byte for byte the same', async () => {
    expect(await strip(plain, 11)).toEqual(plain)
  })
})

const riffChunk = (fourcc: string, body: Uint8Array) =>
  concat(
    ascii(fourcc),
    u32le(body.length),
    body,
    new Uint8Array(body.length & 1)
  )
const webp = (...chunks: Uint8Array[]) => {
  const body = concat(ascii('WEBP'), ...chunks)
  return concat(ascii('RIFF'), u32le(body.length), body)
}
const VP8X = riffChunk('VP8X', Uint8Array.of(0x0e, 0, 0, 0, 1, 0, 0, 1, 0, 0))
// 애니메이션 WebP: ANIM과 프레임(ANMF)이 그대로 남아야 한다.
const ANIMATION = concat(
  riffChunk('ANIM', new Uint8Array(6)),
  riffChunk('ANMF', ascii('frame-0-pixels!')),
  riffChunk('ANMF', ascii('frame-1-pixels'))
)

describe('stripImageMetadata: WebP', () => {
  const xmp = riffChunk('XMP ', ascii('<x:xmpmeta>GPS-in-xmp</x:xmpmeta>'))

  it('blanks EXIF and XMP in place and keeps size, frames and orientation', async () => {
    const dirty = webp(VP8X, ANIMATION, riffChunk('EXIF', exifTiff(6)), xmp)
    for (const chunkSize of [dirty.length, 1, 13, 100]) {
      const clean = await strip(dirty, chunkSize)
      // 크기가 같아야 앞쪽 RIFF 길이와 프레임 위치가 그대로 맞는다.
      expect(clean.length).toBe(dirty.length)
      const frames = webp(VP8X, ANIMATION).length
      expect(clean.subarray(0, frames)).toEqual(dirty.subarray(0, frames))
      for (const secret of ['GPS', 'SecretPhone', 'xmpmeta']) {
        expect(includes(clean, secret)).toBe(false)
      }
      const exif = clean.subarray(frames + 8)
      expect(
        new DataView(exif.buffer, exif.byteOffset).getUint16(18, true)
      ).toBe(6)
    }
  })

  it('handles EXIF that carries the JPEG-style "Exif" prefix', async () => {
    const dirty = webp(
      VP8X,
      riffChunk('VP8 ', ascii('pixels')),
      riffChunk('EXIF', concat(ascii('Exif\0\0'), exifTiff(8, true)))
    )
    const clean = await strip(dirty)
    expect(clean.length).toBe(dirty.length)
    expect(includes(clean, 'GPS')).toBe(false)
    const exif = clean.subarray(clean.length - 266)
    expect(new DataView(exif.buffer, exif.byteOffset).getUint16(18, true)).toBe(
      8
    )
  })

  it('leaves a file without metadata byte for byte the same', async () => {
    const plain = webp(VP8X, ANIMATION)
    expect(await strip(plain, 7)).toEqual(plain)
  })
})

const box = (type: string, ...body: Uint8Array[]) => {
  const content = concat(...body)
  return concat(u32be(content.length + 8), ascii(type), content)
}
const fullBox = (type: string, version: number, ...body: Uint8Array[]) =>
  box(type, Uint8Array.of(version, 0, 0, 0), ...body)
const infe = (id: number, type: string, ...rest: Uint8Array[]) =>
  fullBox('infe', 2, u16be(id), u16be(0), ascii(type), ascii('\0'), ...rest)

/** 이미지(항목 1), EXIF(항목 2), XMP(항목 3)가 mdat에 차례로 든 AVIF. iloc 버전과 meta 안 저장(idat)을 바꿔 볼 수 있다. */
function avif({ ilocVersion = 0, exifInIdat = false } = {}) {
  const ftyp = box('ftyp', ascii('avif'), u32be(0), ascii('avifmif1'))
  const pixels = ascii('av1-coded-pixels')
  const exif = concat(u32be(0), exifTiff(6))
  const xmp = ascii('<x:xmpmeta>GPS-in-xmp</x:xmpmeta>')
  const iinf = fullBox(
    'iinf',
    0,
    u16be(3),
    infe(1, 'av01'),
    infe(2, 'Exif'),
    infe(3, 'mime', ascii('application/rdf+xml\0'))
  )
  const idat = exifInIdat ? box('idat', exif) : new Uint8Array(0)
  // iloc 길이는 오프셋 값과 무관하므로, 먼저 0으로 만들어 mdat 위치를 구한 뒤 다시 만든다.
  const iloc = (mdatAt: number) => {
    const item = (id: number, method: number, offset: number, length: number) =>
      concat(
        ilocVersion < 2 ? u16be(id) : u32be(id),
        ilocVersion > 0 ? u16be(method) : new Uint8Array(0),
        u16be(0),
        u16be(1),
        u32be(offset),
        u32be(length)
      )
    const exifAt = mdatAt + pixels.length
    return fullBox(
      'iloc',
      ilocVersion,
      Uint8Array.of(0x44, 0x00),
      ilocVersion < 2 ? u16be(3) : u32be(3),
      item(1, 0, mdatAt, pixels.length),
      exifInIdat ? item(2, 1, 0, exif.length) : item(2, 0, exifAt, exif.length),
      item(3, 0, exifInIdat ? exifAt : exifAt + exif.length, xmp.length)
    )
  }
  const meta = (mdatAt: number) => fullBox('meta', 0, iinf, iloc(mdatAt), idat)
  const mdatAt = ftyp.length + meta(0).length + 8
  const mdat = box('mdat', pixels, ...(exifInIdat ? [] : [exif]), xmp)
  return { bytes: concat(ftyp, meta(mdatAt), mdat), pixels, exif, xmp }
}

describe('stripImageMetadata: AVIF', () => {
  it.each([
    ['iloc version 0', {}],
    ['iloc version 1', { ilocVersion: 1 }],
    ['iloc version 2', { ilocVersion: 2 }],
    ['EXIF stored inside the meta box', { ilocVersion: 1, exifInIdat: true }],
  ])('blanks the EXIF and XMP items in place (%s)', async (_name, options) => {
    const { bytes, exif, xmp } = avif(options)
    const expected = bytes.slice()
    const at = (part: Uint8Array) =>
      Buffer.from(bytes).indexOf(Buffer.from(part))
    // EXIF는 빈 TIFF, XMP는 공백이 되고 그 밖의 바이트(상자 구조, 픽셀)는 그대로다.
    expected.fill(0, at(exif), at(exif) + exif.length)
    expected.set([0x49, 0x49, 0x2a, 0x00, 0x08], at(exif) + 4)
    expected.fill(0x20, at(xmp), at(xmp) + xmp.length)

    for (const chunkSize of [bytes.length, 1, 13, 100]) {
      const input = bytes.slice()
      expect(await strip(input, chunkSize)).toEqual(expected)
      // 넘겨받은 조각을 고치지 않는다.
      expect(input).toEqual(bytes)
    }
    for (const secret of ['GPS', 'SecretPhone', 'xmpmeta']) {
      expect(includes(expected, secret)).toBe(false)
    }
  })

  it('leaves a file it cannot parse or without metadata unchanged', async () => {
    const { bytes } = avif()
    // meta 상자의 크기가 파일보다 크다.
    const broken = bytes.slice()
    broken.set(u32be(bytes.length * 2), 24)
    expect(await strip(broken, 9)).toEqual(broken)

    const plain = concat(
      box('ftyp', ascii('avif'), u32be(0), ascii('avifmif1')),
      fullBox('meta', 0, fullBox('iinf', 0, u16be(1), infe(1, 'av01'))),
      box('mdat', ascii('av1-coded-pixels'))
    )
    expect(await strip(plain, 5)).toEqual(plain)
  })
})

describe('stripImageMetadata: other input', () => {
  it('passes formats it does not rewrite through unchanged', async () => {
    const gif = concat(ascii('GIF89a'), new Uint8Array(20), ascii('frames'))
    expect(await strip(gif, 4)).toEqual(gif)
    expect(await strip(new Uint8Array(0))).toEqual(new Uint8Array(0))
    expect(await strip(Uint8Array.of(0xff))).toEqual(Uint8Array.of(0xff))
  })

  it('passes a failure of the source on to the reader', async () => {
    const source = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('TOO_LARGE'))
      },
    })
    await expect(
      new Response(stripImageMetadata(source)).arrayBuffer()
    ).rejects.toThrow('TOO_LARGE')
  })
})
