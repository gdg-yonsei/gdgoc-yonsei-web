// 이미지 파일에서 EXIF·XMP·IPTC·주석 같은 메타데이터를 뺀다. 휴대폰 사진의 EXIF에는 촬영 위치(GPS),
// 시각, 기기 정보가 들어 있고, 올린 원본은 공개 이미지 도메인에서 누구나 내려받을 수 있다.
//
// 픽셀을 다시 인코딩하지 않고 파일 구조(컨테이너)에서 메타데이터 조각만 빼거나 지운다. 그래서 화질과
// 애니메이션 프레임은 그대로이고, 스트림으로 처리해 파일 전체를 메모리에 올리지 않는다. 사진이 돌아가
// 보이지 않도록 EXIF의 방향(Orientation) 값 하나만 남긴다.
//
// - JPEG: APP1(EXIF, XMP), APP13(IPTC), COM 조각을 뺀다. 첫 스캔 뒤는 그대로 둔다.
// - PNG: tEXt, zTXt, iTXt, tIME, eXIf 청크와 IEND 뒤에 덧붙은 데이터를 뺀다.
// - WebP: 앞쪽에 적힌 전체 길이를 바꿀 수 없어, EXIF·XMP 청크의 내용을 같은 길이로 덮어쓴다.
// - AVIF: 항목 위치가 파일 오프셋으로 적혀 있어, EXIF·XMP 항목의 내용을 같은 길이로 덮어쓴다.
//   방향은 EXIF가 아니라 irot·imir 속성에 있어 그대로 남는다.
// - GIF와 알 수 없는 형식은 그대로 통과시킨다(GIF에는 EXIF가 없다).
//
// 브라우저(lib/upload-image.ts)와 서버(lib/server/storage/r2.ts)가 함께 쓰므로 Node 전용 API를 쓰지 않는다.

/** 메타데이터를 빼는 형식(Content-Type). 나머지 형식은 처리해도 바뀌지 않는다. */
export const METADATA_STRIPPED_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
])

const EMPTY = new Uint8Array(0)
/** 방향을 읽으려고 메모리에 올리는 EXIF의 최대 크기. 넘으면 방향 없이 지운다. */
const MAX_EXIF_BYTES = 1024 * 1024
/** 항목 위치를 읽으려고 메모리에 올리는 AVIF meta 상자의 최대 크기. 넘으면 그대로 통과시킨다. */
const MAX_AVIF_META_BYTES = 4 * 1024 * 1024
const FILL_CHUNK_BYTES = 64 * 1024

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0)
  )
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => char.charCodeAt(0))
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array, at = 0): boolean {
  return (
    bytes.length >= at + prefix.length &&
    prefix.every((byte, index) => bytes[at + index] === byte)
  )
}

const EXIF_PREFIX = ascii('Exif\0\0')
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
const RIFF = ascii('RIFF')
const WEBP = ascii('WEBP')
const FTYP = ascii('ftyp')
const AVIF = ascii('avif')
const AVIS = ascii('avis')

/** 스트림을 필요한 만큼만 읽는 커서. 큰 구간은 모으지 않고 받은 조각째 넘긴다. */
class ByteSource {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>
  private buffer: Uint8Array = EMPTY
  private ended = false

  constructor(reader: ReadableStreamDefaultReader<Uint8Array>) {
    this.reader = reader
  }

  private async fill(): Promise<void> {
    const { done, value } = await this.reader.read()
    if (done) {
      this.ended = true
    } else if (value.length > 0) {
      this.buffer = this.buffer.length > 0 ? concat(this.buffer, value) : value
    }
  }

  /** n바이트를 모아 돌려준다. 스트림이 먼저 끝나면 남은 만큼만 돌려준다. */
  async read(n: number): Promise<Uint8Array> {
    while (this.buffer.length < n && !this.ended) await this.fill()
    const taken = this.buffer.subarray(0, n)
    this.buffer = this.buffer.subarray(taken.length)
    return taken
  }

  /** 읽은 바이트를 되돌려 놓는다(형식을 알아보려고 앞부분을 읽었을 때). */
  unread(bytes: Uint8Array) {
    this.buffer = concat(bytes, this.buffer)
  }

  /** n바이트를 모으지 않고 조각째 넘긴다. */
  async *pass(n: number): AsyncGenerator<Uint8Array> {
    let left = n
    while (left > 0) {
      if (this.buffer.length === 0) {
        if (this.ended) return
        await this.fill()
        continue
      }
      const taken = this.buffer.subarray(0, left)
      this.buffer = this.buffer.subarray(taken.length)
      left -= taken.length
      yield taken
    }
  }

  /** n바이트를 버린다. 실제로 버린 바이트 수를 돌려준다. */
  async skip(n: number): Promise<number> {
    let skipped = 0
    for await (const taken of this.pass(n)) skipped += taken.length
    return skipped
  }

  /** 남은 전부를 조각째 넘긴다. */
  async *rest(): AsyncGenerator<Uint8Array> {
    for (;;) {
      if (this.buffer.length > 0) {
        const taken = this.buffer
        this.buffer = EMPTY
        yield taken
      }
      if (this.ended) return
      await this.fill()
    }
  }
}

/** EXIF(TIFF)의 IFD0에서 방향 값(1~8)을 읽는다. 없거나 읽을 수 없으면 null. */
function readOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 14) return null
  const little = tiff[0] === 0x49 && tiff[1] === 0x49
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return null

  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  if (view.getUint16(2, little) !== 42) return null
  const ifd = view.getUint32(4, little)
  if (ifd + 2 > tiff.length) return null

  const count = view.getUint16(ifd, little)
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12
    if (entry + 12 > tiff.length) return null
    if (view.getUint16(entry, little) === 0x0112) {
      const orientation = view.getUint16(entry + 8, little)
      return orientation >= 1 && orientation <= 8 ? orientation : null
    }
  }
  return null
}

/** 방향 태그 하나만 든 EXIF(TIFF, 26바이트). 방향이 없거나 기본값(1)이면 태그 없는 빈 TIFF(14바이트). */
function orientationTiff(orientation: number | null): Uint8Array {
  const header = [0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]
  return orientation !== null && orientation > 1
    ? Uint8Array.of(
        ...header,
        ...[0x01, 0x00],
        ...[
          0x12,
          0x01,
          0x03,
          0x00,
          0x01,
          0x00,
          0x00,
          0x00,
          orientation,
          0,
          0,
          0,
        ],
        ...[0, 0, 0, 0]
      )
    : Uint8Array.of(...header, 0, 0, 0, 0, 0, 0)
}

/** 화면에 영향을 주는 방향(2~8)만 남길 가치가 있다. */
function keptOrientation(tiff: Uint8Array): number | null {
  const orientation = readOrientation(tiff)
  return orientation !== null && orientation > 1 ? orientation : null
}

async function* stripJpeg(source: ByteSource): AsyncGenerator<Uint8Array> {
  yield await source.read(2)

  for (;;) {
    const marker = await source.read(2)
    if (marker.length < 2 || marker[0] !== 0xff) {
      // 조각 구조가 아니다. 더 해석하지 않고 그대로 넘긴다.
      yield marker
      yield* source.rest()
      return
    }
    const type = marker[1]!
    if (type === 0xff) {
      // 마커 앞의 채움 바이트. 한 바이트만 넘기고 다시 마커를 읽는다.
      yield marker.subarray(0, 1)
      source.unread(marker.subarray(1))
      continue
    }
    // 스캔이 시작되면(SOS) 뒤는 픽셀 데이터다. 끝(EOI)이어도 남은 것은 그대로 둔다.
    if (type === 0xda || type === 0xd9) {
      yield marker
      yield* source.rest()
      return
    }
    // 길이가 없는 마커.
    if (type === 0x01 || (type >= 0xd0 && type <= 0xd7)) {
      yield marker
      continue
    }

    const lengthBytes = await source.read(2)
    const length =
      lengthBytes.length === 2 ? (lengthBytes[0]! << 8) | lengthBytes[1]! : 0
    if (length < 2) {
      yield concat(marker, lengthBytes)
      yield* source.rest()
      return
    }
    const bodyLength = length - 2

    if (type === 0xe1) {
      // APP1: EXIF 또는 XMP. EXIF는 방향만 남기고, 나머지는 통째로 뺀다.
      const body = await source.read(bodyLength)
      if (startsWith(body, EXIF_PREFIX)) {
        const orientation = keptOrientation(body.subarray(EXIF_PREFIX.length))
        if (orientation !== null) {
          const exif = concat(EXIF_PREFIX, orientationTiff(orientation))
          yield concat(marker, Uint8Array.of(0, exif.length + 2), exif)
        }
      }
      continue
    }
    if (type === 0xed || type === 0xfe) {
      // APP13(IPTC·Photoshop 정보), COM(주석).
      await source.skip(bodyLength)
      continue
    }

    yield concat(marker, lengthBytes)
    yield* source.pass(bodyLength)
  }
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) {
    crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return crc >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function uint32be(value: number): Uint8Array {
  return Uint8Array.of(
    value >>> 24,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff
  )
}

/** 화면에 쓰이지 않고 글·시각·EXIF를 담는 PNG 청크. */
const PNG_METADATA_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME', 'eXIf'])

async function* stripPng(source: ByteSource): AsyncGenerator<Uint8Array> {
  yield await source.read(PNG_SIGNATURE.length)

  for (;;) {
    const header = await source.read(8)
    if (header.length < 8) {
      yield header
      return
    }
    const length = new DataView(
      header.buffer,
      header.byteOffset,
      header.byteLength
    ).getUint32(0)
    const type = String.fromCharCode(...header.subarray(4))

    if (type === 'IEND') {
      // 마지막 청크. 뒤에 덧붙은 데이터는 이미지가 아니므로 넘기지 않는다.
      yield header
      yield* source.pass(length + 4)
      return
    }
    if (!PNG_METADATA_CHUNKS.has(type)) {
      yield header
      yield* source.pass(length + 4)
      continue
    }
    if (type !== 'eXIf' || length > MAX_EXIF_BYTES) {
      await source.skip(length + 4)
      continue
    }

    const orientation = keptOrientation(await source.read(length))
    await source.skip(4)
    if (orientation !== null) {
      const chunk = concat(ascii('eXIf'), orientationTiff(orientation))
      yield concat(uint32be(chunk.length - 4), chunk, uint32be(crc32(chunk)))
    }
  }
}

/** 같은 바이트로 채운 n바이트를 조각으로 나눠 넘긴다. */
function* filled(n: number, byte: number): Generator<Uint8Array> {
  for (let left = n; left > 0; left -= FILL_CHUNK_BYTES) {
    yield new Uint8Array(Math.min(left, FILL_CHUNK_BYTES)).fill(byte)
  }
}

// WebP는 EXIF·XMP 청크가 픽셀 뒤에 오고 파일 맨 앞에 전체 길이가 적혀 있다. 스트림에서는 이미 보낸
// 길이를 고칠 수 없으므로 청크를 빼지 않고, 같은 길이의 내용으로 덮어쓴다(EXIF는 방향만 든 TIFF와 0,
// XMP는 공백). 파일 크기와 다른 청크의 위치는 그대로다.
async function* stripWebp(source: ByteSource): AsyncGenerator<Uint8Array> {
  yield await source.read(12)

  for (;;) {
    const header = await source.read(8)
    if (header.length < 8) {
      yield header
      return
    }
    const type = String.fromCharCode(...header.subarray(0, 4))
    const size = new DataView(
      header.buffer,
      header.byteOffset,
      header.byteLength
    ).getUint32(4, true)
    // 청크 내용은 짝수 길이로 맞춘다.
    const padded = size + (size & 1)
    yield header

    if (type === 'EXIF' && size <= MAX_EXIF_BYTES) {
      const body = await source.read(padded)
      const tiff = startsWith(body, EXIF_PREFIX)
        ? body.subarray(EXIF_PREFIX.length)
        : body
      const replacement = new Uint8Array(body.length)
      const kept = orientationTiff(keptOrientation(tiff))
      if (kept.length <= size) replacement.set(kept)
      yield replacement
    } else if (type === 'EXIF') {
      yield* filled(await source.skip(padded), 0)
    } else if (type === 'XMP ') {
      const skipped = await source.skip(padded)
      yield* filled(Math.min(skipped, size), 0x20)
      yield* filled(skipped - Math.min(skipped, size), 0)
    } else {
      yield* source.pass(padded)
    }
  }
}

// AVIF의 EXIF 항목 내용: TIFF 시작 위치(4바이트, 0) 뒤에 태그 없는 빈 TIFF.
const AVIF_EMPTY_EXIF = concat(new Uint8Array(4), orientationTiff(null))

/** 덮어쓸 파일 구간. at은 항목 안에서 이 구간이 시작하는 위치, 내용은 head 다음에 pad를 채운 것이다. */
type Blank = {
  start: number
  end: number
  at: number
  head: Uint8Array
  pad: number
}

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + 4))
}

/** 상자 안의 하위 상자를 차례로 돌려준다. 크기가 맞지 않으면 RangeError를 던진다. */
function* childBoxes(
  bytes: Uint8Array,
  from: number
): Generator<{ type: string; start: number; end: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = from
  while (at < bytes.length) {
    const size = view.getUint32(at)
    if (size < 8 || at + size > bytes.length) throw new RangeError('box size')
    yield { type: fourcc(bytes, at + 4), start: at + 8, end: at + size }
    at += size
  }
}

function readUint(view: DataView, at: number, size: number): number {
  if (size === 0) return 0
  if (size === 4) return view.getUint32(at)
  if (size === 8) return Number(view.getBigUint64(at))
  throw new RangeError('field size')
}

/**
 * AVIF meta 상자에서 EXIF·XMP 항목이 차지하는 파일 구간을 찾는다.
 * meta는 상자 머리(8바이트) 뒤의 내용이고 metaOffset은 그 내용의 파일 오프셋이다.
 * 해석할 수 없는 구조면 빈 목록을 돌려줘 파일을 그대로 둔다.
 */
function findAvifMetadata(meta: Uint8Array, metaOffset: number): Blank[] {
  try {
    const view = new DataView(meta.buffer, meta.byteOffset, meta.byteLength)
    /** 항목 id → XMP 여부(아니면 EXIF). */
    const metadataItems = new Map<number, boolean>()
    let iloc: { start: number; end: number } | null = null
    let idatOffset: number | null = null

    for (const box of childBoxes(meta, 4)) {
      if (box.type === 'iloc') iloc = box
      if (box.type === 'idat') idatOffset = metaOffset + box.start
      if (box.type !== 'iinf') continue

      const countBytes = meta[box.start] === 0 ? 2 : 4
      for (const infe of childBoxes(
        meta.subarray(0, box.end),
        box.start + 4 + countBytes
      )) {
        const version = meta[infe.start]!
        if (infe.type !== 'infe' || version < 2) continue
        const idBytes = version === 2 ? 2 : 4
        const id =
          idBytes === 2
            ? view.getUint16(infe.start + 4)
            : view.getUint32(infe.start + 4)
        // id 뒤에 보호 색인(2바이트), 항목 종류(4바이트), 이름(0으로 끝남), mime이면 내용 형식이 온다.
        const typeAt = infe.start + 4 + idBytes + 2
        const type = fourcc(meta, typeAt)
        if (type === 'Exif') {
          metadataItems.set(id, false)
        } else if (type === 'mime') {
          const nameEnd = meta.indexOf(0, typeAt + 4)
          const contentTypeEnd = meta.indexOf(0, nameEnd + 1)
          if (nameEnd < 0 || contentTypeEnd < 0) continue
          const contentType = String.fromCharCode(
            ...meta.subarray(nameEnd + 1, contentTypeEnd)
          )
          if (contentType === 'application/rdf+xml') {
            metadataItems.set(id, true)
          }
        }
      }
    }
    if (!iloc || metadataItems.size === 0) return []

    const version = meta[iloc.start]!
    const offsetSize = meta[iloc.start + 4]! >> 4
    const lengthSize = meta[iloc.start + 4]! & 0x0f
    const baseOffsetSize = meta[iloc.start + 5]! >> 4
    const indexSize = version > 0 ? meta[iloc.start + 5]! & 0x0f : 0
    let at = iloc.start + 6
    const itemCount = version < 2 ? view.getUint16(at) : view.getUint32(at)
    at += version < 2 ? 2 : 4

    const blanks: Blank[] = []
    for (let item = 0; item < itemCount; item++) {
      const id = version < 2 ? view.getUint16(at) : view.getUint32(at)
      at += version < 2 ? 2 : 4
      // 0: 파일 오프셋, 1: meta 안의 idat 기준, 2: 다른 항목 기준(다루지 않는다).
      const method = version > 0 ? view.getUint16(at) & 0x0f : 0
      if (version > 0) at += 2
      const dataReference = view.getUint16(at)
      at += 2
      const baseOffset = readUint(view, at, baseOffsetSize)
      at += baseOffsetSize
      const extentCount = view.getUint16(at)
      at += 2

      const extents: Array<{ start: number; length: number }> = []
      for (let extent = 0; extent < extentCount; extent++) {
        at += indexSize
        const offset = readUint(view, at, offsetSize)
        at += offsetSize
        const length = readUint(view, at, lengthSize)
        at += lengthSize
        extents.push({ start: baseOffset + offset, length })
      }

      const isXmp = metadataItems.get(id)
      const origin = method === 0 ? 0 : method === 1 ? idatOffset : null
      if (
        isXmp === undefined ||
        origin === null ||
        dataReference !== 0 ||
        extents.some(({ length }) => length === 0)
      ) {
        continue
      }

      const total = extents.reduce((sum, { length }) => sum + length, 0)
      const head =
        !isXmp && total >= AVIF_EMPTY_EXIF.length ? AVIF_EMPTY_EXIF : EMPTY
      let position = 0
      for (const { start, length } of extents) {
        blanks.push({
          start: origin + start,
          end: origin + start + length,
          at: position,
          head,
          pad: isXmp ? 0x20 : 0,
        })
        position += length
      }
    }
    return blanks
  } catch {
    return []
  }
}

/** 파일의 offset 위치에 놓이는 조각에서 덮어쓸 구간을 채운다. 겹치지 않으면 조각을 그대로 돌려준다. */
function blanked(
  chunk: Uint8Array,
  offset: number,
  blanks: Blank[]
): Uint8Array {
  let out = chunk
  for (const { start, end, at, head, pad } of blanks) {
    const from = Math.max(start, offset)
    const to = Math.min(end, offset + chunk.length)
    if (from >= to) continue
    // 받은 조각은 호출한 쪽의 것일 수 있어 복사본을 고친다.
    if (out === chunk) out = chunk.slice()
    for (let position = from; position < to; position++) {
      out[position - offset] = head[at + position - start] ?? pad
    }
  }
  return out
}

// AVIF는 meta 상자의 iloc에 항목마다 파일 오프셋이 적혀 있어 바이트를 빼면 이미지 위치가 어긋난다.
// meta 상자를 읽어 EXIF·XMP 항목의 구간을 찾고, 그 구간만 같은 길이로 덮어쓴다.
// meta가 이미지 데이터(mdat)보다 뒤에 오는 드문 파일은 이미 보낸 부분을 고칠 수 없어 그대로 둔다.
async function* stripAvif(source: ByteSource): AsyncGenerator<Uint8Array> {
  let offset = 0

  for (;;) {
    const header = await source.read(8)
    if (header.length < 8) {
      yield header
      return
    }
    const size = new DataView(
      header.buffer,
      header.byteOffset,
      header.byteLength
    ).getUint32(0)
    yield header

    // 크기 0(파일 끝까지)과 1(64비트 크기)인 상자 뒤에서는 meta를 찾지 않는다.
    if (size < 8) {
      yield* source.rest()
      return
    }
    if (fourcc(header, 4) !== 'meta' || size > MAX_AVIF_META_BYTES) {
      yield* source.pass(size - 8)
      offset += size
      continue
    }

    const meta = await source.read(size - 8)
    const blanks =
      meta.length === size - 8 ? findAvifMetadata(meta, offset + 8) : []
    offset += 8
    yield blanked(meta, offset, blanks)
    offset += meta.length
    for await (const chunk of source.rest()) {
      yield blanked(chunk, offset, blanks)
      offset += chunk.length
    }
    return
  }
}

async function* strip(source: ByteSource): AsyncGenerator<Uint8Array> {
  const head = await source.read(12)
  source.unread(head)

  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    yield* stripJpeg(source)
  } else if (startsWith(head, PNG_SIGNATURE)) {
    yield* stripPng(source)
  } else if (startsWith(head, RIFF) && startsWith(head, WEBP, 8)) {
    yield* stripWebp(source)
  } else if (
    startsWith(head, FTYP, 4) &&
    (startsWith(head, AVIF, 8) || startsWith(head, AVIS, 8))
  ) {
    yield* stripAvif(source)
  } else {
    yield* source.rest()
  }
}

/**
 * 이미지 스트림에서 메타데이터를 뺀 스트림을 돌려준다. 형식은 앞부분의 매직 바이트로 알아낸다.
 * 구조를 해석할 수 없는 파일은 실패시키지 않고 남은 부분을 그대로 넘긴다. 원본 스트림의 오류는
 * 그대로 전달한다.
 */
export function stripImageMetadata(
  source: ReadableStream<Uint8Array>
): ReadableStream<Uint8Array> {
  const reader = source.getReader()
  const chunks = strip(new ByteSource(reader))

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        // 빈 조각만 넘기고 끝내면 다시 불리지 않으므로, 내용이 있는 조각이 나올 때까지 진행한다.
        for (;;) {
          const next = await chunks.next()
          if (next.done) {
            // 뒤에 버린 데이터가 남아 있을 수 있다. 원본을 닫아 연결을 돌려준다.
            await reader.cancel().catch(() => undefined)
            controller.close()
            return
          }
          if (next.value.length > 0) {
            controller.enqueue(next.value)
            return
          }
        }
      } catch (error) {
        await reader.cancel(error).catch(() => undefined)
        controller.error(error)
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined)
    },
  })
}
