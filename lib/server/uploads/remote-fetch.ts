// 리다이렉트마다 DNS가 사설·루프백·링크 로컬 등 차단 대역인지 검사하며 크기·전송 시간을 제한한다.
// 검사한 뒤 DNS가 바뀌어도(rebinding) 배포된 Worker의 fetch는 IP 주소로 된 URL과 사설·루프백·Cloudflare 내부 주소로
// 풀리는 호스트에 연결하지 않는다(developers.cloudflare.com/workers/runtime-apis/fetch, Outbound IP protections).
// 로컬 workerd에는 이 보호가 없다.
import 'server-only'

import { Resolver } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

export type UploadErrorCode =
  'BLOCKED_URL' | 'TOO_LARGE' | 'NOT_IMAGE' | 'FETCH_FAILED'

/** `message`는 서버 로그용 상세 사유다. 사용자에게 보일 문구는 호출 서비스가 code로 정한다. */
export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** 연결을 거부할 IP 대역(사설망, 루프백, 문서용, 멀티캐스트 등). */
const blocked = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [
  // IPv4-compatible(::a.b.c.d)·미지정·루프백 주소를 포함한다.
  ['::', 96],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  // IPv4-translated(::ffff:0:a.b.c.d): 안에 임의의 IPv4를 담는다.
  ['::ffff:0:0:0', 96],
  ['100::', 64],
  // Teredo: 안에 임의의 IPv4(사설 포함)를 담을 수 있다.
  ['2001::', 32],
  // 6to4: 안에 임의의 IPv4(사설 포함)를 담을 수 있다.
  ['2002::', 16],
  ['2001:db8::', 32],
  // 문서용(RFC 9637)과 SRv6 SID(RFC 9602).
  ['3fff::', 20],
  ['5f00::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  // 옛 사이트 로컬 대역.
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6')
}

/** 사설·루프백·링크로컬·예약 대역이 아닌 공인 주소인지. IPv4-mapped IPv6 도 풀어서 본다. */
export function isPublicAddress(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  const ip = mapped?.[1] ?? address
  const family = isIP(ip)
  if (family === 0) return false
  return !blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}

/** 호스트 이름의 주소를 돌려준다. 여러 개면 모두 공인 주소여야 한다. */
type LookupFn = (hostname: string) => Promise<string | readonly string[]>

// Worker의 node:dns는 1.1.1.1에 DNS over HTTPS로 묻는다. `timeout`과 `tries`는 무시하므로 호출자의 signal로 끊는다.
const resolver = new Resolver()

const defaultLookup: LookupFn = async (hostname) => {
  const [v4, v6] = await Promise.allSettled([
    resolver.resolve4(hostname),
    resolver.resolve6(hostname),
  ])
  return [
    ...(v4.status === 'fulfilled' ? v4.value : []),
    ...(v6.status === 'fulfilled' ? v6.value : []),
  ]
}

const HEADERS_TIMEOUT_MS = 30_000
/** 200MB 를 느린 원본에서 받는 데 필요한 전체 전송 한도. */
const TRANSFER_TIMEOUT_MS = 10 * 60 * 1000

// fetch는 응답이 선언한 Content-Encoding을 한도 없이 풀어 준다. 작은 압축 응답으로 CPU를
// 쓰게 만들 수 없도록 압축하지 않은 응답만 요청하고, 그래도 압축해 보내면 본문을 읽지 않고 거부한다.
// Workers의 fetch는 User-Agent를 붙이지 않는다. 없으면 403으로 답하는 호스트(위키미디어 등)가 있어 직접 넣는다.
const REQUEST_HEADERS = {
  'accept-encoding': 'identity',
  'user-agent': 'Mozilla/5.0 (compatible; image-import)',
}

/** signal이 먼저 중단되면 기다리지 않고 거절한다(시간 제한이 없는 DNS 조회용). */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('aborted'))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** 호스트가 공인 주소로만 풀리는지 확인하고 아니면 `UploadError`를 던진다. */
export async function assertPublicHost(
  url: URL,
  signal: AbortSignal,
  lookup: LookupFn = defaultLookup
): Promise<void> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  let addresses: readonly string[]
  try {
    addresses = isIP(hostname)
      ? [hostname]
      : [await abortable(lookup(hostname), signal)].flat()
  } catch {
    throw new UploadError('FETCH_FAILED', 'The host could not be resolved.')
  }
  if (addresses.length === 0) {
    throw new UploadError('FETCH_FAILED', 'The host could not be resolved.')
  }
  if (!addresses.every(isPublicAddress)) {
    throw new UploadError(
      'BLOCKED_URL',
      'The URL resolves to a non-public address.'
    )
  }
}

/** 받지 않을 응답은 본문을 닫고 거부한다. 닫지 않으면 연결과 디코더가 계속 붙잡힌다. */
async function refuse(
  response: Response,
  code: UploadErrorCode,
  message: string
): Promise<never> {
  await response.body?.cancel().catch(() => undefined)
  throw new UploadError(code, message)
}

// 자격 증명 없는 HTTPS만 허용하고 매 홉 공인 DNS·maxRedirects·image/*·선언 크기를 검사한다.
// 실제 크기 한도는 R2 업로드에서 스트림을 읽으며 다시 강제한다.
export async function fetchPublicImage(
  rawUrl: string,
  opts: {
    maxBytes: number
    maxRedirects?: number
    lookup?: LookupFn
    fetchImpl?: typeof fetch
    headersTimeoutMs?: number
  }
): Promise<{
  body: ReadableStream<Uint8Array>
  contentType: string
  contentLength: number | null
}> {
  const lookup = opts.lookup ?? defaultLookup
  const fetchImpl = opts.fetchImpl ?? fetch
  const maxRedirects = opts.maxRedirects ?? 3
  // 전체 전송은 10분, 홉마다 응답 헤더까지는 30초. 헤더가 오면 그 타이머만 푼다.
  const transfer = AbortSignal.timeout(TRANSFER_TIMEOUT_MS)

  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new UploadError('BLOCKED_URL', 'The URL is not valid.')
  }

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new UploadError(
        'BLOCKED_URL',
        'Only public https URLs are allowed.'
      )
    }

    // 홉마다 DNS 조회부터 응답 헤더까지 한 타이머로 제한한다.
    const headersWait = new AbortController()
    const headersTimer = setTimeout(
      () => headersWait.abort(new Error('headers timeout')),
      opts.headersTimeoutMs ?? HEADERS_TIMEOUT_MS
    )
    let response: Response
    try {
      await assertPublicHost(url, headersWait.signal, lookup)

      try {
        response = await fetchImpl(url, {
          redirect: 'manual',
          cache: 'no-store',
          headers: REQUEST_HEADERS,
          signal: AbortSignal.any([transfer, headersWait.signal]),
        })
      } catch (error) {
        if (error instanceof UploadError) throw error
        throw new UploadError(
          'FETCH_FAILED',
          'The image could not be downloaded.'
        )
      }
    } finally {
      clearTimeout(headersTimer)
    }

    if (response.status >= 300 && response.status < 400) {
      // 따라가지 않는 응답 본문은 바로 닫아 연결을 돌려준다.
      await response.body?.cancel().catch(() => undefined)
      const location = response.headers.get('location')
      if (!location) {
        throw new UploadError('FETCH_FAILED', 'Redirect without a location.')
      }
      try {
        url = new URL(location, url)
      } catch {
        // URL 생성 오류에는 기준 URL(쿼리 포함)이 실려 있어 그대로 던지지 않는다.
        throw new UploadError(
          'FETCH_FAILED',
          'Redirect to an invalid location.'
        )
      }
      continue
    }

    const encoding = response.headers.get('content-encoding')
    if (encoding && encoding.trim().toLowerCase() !== 'identity') {
      return refuse(
        response,
        'FETCH_FAILED',
        'The remote server sent a compressed response.'
      )
    }

    if (!response.ok || !response.body) {
      return refuse(
        response,
        'FETCH_FAILED',
        `The remote server answered ${response.status}.`
      )
    }

    const contentType =
      response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() ?? ''
    if (!contentType.startsWith('image/')) {
      return refuse(
        response,
        'NOT_IMAGE',
        'The URL does not point to an image.'
      )
    }

    const declared = Number(response.headers.get('content-length'))
    const contentLength =
      response.headers.has('content-length') && Number.isFinite(declared)
        ? declared
        : null
    if (contentLength !== null && contentLength > opts.maxBytes) {
      return refuse(response, 'TOO_LARGE', 'The image exceeds the 200MB limit.')
    }

    return { body: response.body, contentType, contentLength }
  }

  throw new UploadError('BLOCKED_URL', 'Too many redirects.')
}
