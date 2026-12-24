import { describe, expect, it, vi } from 'vitest'
import {
  createPinnedLookup,
  fetchPublicImage,
  isPublicAddress,
} from '@/lib/server/uploads/remote-fetch'

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::7f00:1',
    '2002:7f00:1::',
    '64:ff9b:1::1',
    '100::1',
    // 옛 사이트 로컬, Teredo, IPv4-translated, 문서용, SRv6 SID
    'fec0::1',
    '2001::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '::ffff:0:7f00:1',
    '3fff::1',
    '5f00::1',
    // IPv4-mapped 주소의 16진 표기
    '::ffff:7f00:1',
    '::ffff:a00:5',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false)
  })

  it('allows public addresses', () => {
    expect(isPublicAddress('93.184.216.34')).toBe(true)
    expect(isPublicAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(true)
    expect(isPublicAddress('2001:4860:4860::8888')).toBe(true)
  })
})

describe('createPinnedLookup', () => {
  const lookupWith = (
    resolved: { address: string; family: 4 | 6 }[],
    options: { all?: boolean; family?: number } = {}
  ) =>
    new Promise<unknown[]>((resolve) =>
      createPinnedLookup(async () => resolved)(
        'host.test',
        options,
        (...result: unknown[]) => resolve(result)
      )
    )

  it('refuses to connect when any resolved address is not public', async () => {
    const [error] = await lookupWith([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ])
    expect(error).toMatchObject({ code: 'BLOCKED_URL' })
  })

  it('hands every public address to a connection that asks for all', async () => {
    const resolved = [
      { address: '93.184.216.34', family: 4 as const },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 as const },
    ]
    expect(await lookupWith(resolved, { all: true })).toEqual([null, resolved])
    expect(await lookupWith(resolved)).toEqual([null, '93.184.216.34', 4])
    expect(await lookupWith(resolved, { family: 6 })).toEqual([
      null,
      '2606:2800:220:1:248:1893:25c8:1946',
      6,
    ])
  })
})

describe('fetchPublicImage', () => {
  const publicLookup = vi.fn(async () => '93.184.216.34')

  it('rejects non-https URLs', async () => {
    await expect(
      fetchPublicImage('http://example.com/a.png', {
        maxBytes: 10,
        lookup: publicLookup,
      })
    ).rejects.toMatchObject({ code: 'BLOCKED_URL' })
  })

  it('rejects hosts that resolve to private addresses', async () => {
    const fetchImpl = vi.fn()
    await expect(
      fetchPublicImage('https://internal.test/a.png', {
        maxBytes: 10,
        lookup: async () => '10.0.0.5',
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'BLOCKED_URL' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('blocks a redirect to a private address on the second hop', async () => {
    const lookup = vi.fn(async (host: string) =>
      host === 'public.test' ? '93.184.216.34' : '10.0.0.5'
    )
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://internal.test/x.png' },
        })
    )
    await expect(
      fetchPublicImage('https://public.test/a.png', {
        maxBytes: 10,
        lookup,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'BLOCKED_URL' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives up after too many redirects', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: '/again' } })
    )
    await expect(
      fetchPublicImage('https://public.test/a.png', {
        maxBytes: 10,
        lookup: publicLookup,
        fetchImpl,
        maxRedirects: 2,
      })
    ).rejects.toMatchObject({ code: 'BLOCKED_URL' })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('rejects a declared content-length over the limit', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('x', {
          headers: { 'content-type': 'image/png', 'content-length': '999' },
        })
    )
    await expect(
      fetchPublicImage('https://public.test/a.png', {
        maxBytes: 10,
        lookup: publicLookup,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'TOO_LARGE' })
  })

  it('rejects non-image responses', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('<html>', { headers: { 'content-type': 'text/html' } })
    )
    await expect(
      fetchPublicImage('https://public.test/a.png', {
        maxBytes: 10,
        lookup: publicLookup,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'NOT_IMAGE' })
  })

  it('returns the body stream and content type for a public image', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('png', {
          headers: {
            'content-type': 'image/png; charset=binary',
            'content-length': '3',
          },
        })
    )
    const result = await fetchPublicImage('https://public.test/a.png', {
      maxBytes: 10,
      lookup: publicLookup,
      fetchImpl,
    })
    expect(result.contentType).toBe('image/png')
    expect(result.contentLength).toBe(3)
    expect(result.body).toBeInstanceOf(ReadableStream)
  })

  it('cancels the body of a redirect response before following it', async () => {
    const cancel = vi.fn(async () => undefined)
    const redirect = new Response('moved', {
      status: 302,
      headers: { location: 'https://public.test/b.png' },
    })
    Object.defineProperty(redirect, 'body', { value: { cancel } })
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(redirect)
      .mockResolvedValueOnce(
        new Response('png', { headers: { 'content-type': 'image/png' } })
      )
    await fetchPublicImage('https://public.test/a.png', {
      maxBytes: 10,
      lookup: publicLookup,
      fetchImpl,
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('blocks a host when one of its addresses is private', async () => {
    const fetchImpl = vi.fn()
    await expect(
      fetchPublicImage('https://mixed.test/a.png', {
        maxBytes: 10,
        lookup: async () => ['93.184.216.34', '10.0.0.5'],
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'BLOCKED_URL' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('blocks an IPv4-mapped loopback literal', async () => {
    const fetchImpl = vi.fn()
    await expect(
      fetchPublicImage('https://[::ffff:7f00:1]/a.png', {
        maxBytes: 10,
        fetchImpl,
      })
    ).rejects.toMatchObject({ code: 'BLOCKED_URL' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('asks for an uncompressed response', async () => {
    const sent: RequestInit[] = []
    await fetchPublicImage('https://public.test/a.png', {
      maxBytes: 10,
      lookup: publicLookup,
      fetchImpl: (async (...[, init]: [URL, RequestInit]) => {
        sent.push(init)
        return new Response('png', { headers: { 'content-type': 'image/png' } })
      }) as unknown as typeof fetch,
    })
    expect(new Headers(sent[0]?.headers).get('accept-encoding')).toBe(
      'identity'
    )
  })

  it.each(['gzip', 'gzip, br', 'BR'])(
    'refuses a response encoded with %s without reading it',
    async (encoding) => {
      const cancel = vi.fn(async () => undefined)
      const response = new Response('x', {
        headers: { 'content-type': 'image/png', 'content-encoding': encoding },
      })
      Object.defineProperty(response, 'body', { value: { cancel } })
      await expect(
        fetchPublicImage('https://public.test/a.png', {
          maxBytes: 10,
          lookup: publicLookup,
          fetchImpl: vi.fn(async () => response),
        })
      ).rejects.toMatchObject({ code: 'FETCH_FAILED' })
      expect(cancel).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    ['an error status', { status: 500 }, 'FETCH_FAILED'],
    [
      'a non-image type',
      { headers: { 'content-type': 'text/html' } },
      'NOT_IMAGE',
    ],
    [
      'a declared size over the limit',
      { headers: { 'content-type': 'image/png', 'content-length': '999' } },
      'TOO_LARGE',
    ],
  ] as const)(
    'cancels the body when it refuses %s',
    async (_name, init, code) => {
      const cancel = vi.fn(async () => undefined)
      const response = new Response('x', init)
      Object.defineProperty(response, 'body', { value: { cancel } })
      await expect(
        fetchPublicImage('https://public.test/a.png', {
          maxBytes: 10,
          lookup: publicLookup,
          fetchImpl: vi.fn(async () => response),
        })
      ).rejects.toMatchObject({ code })
      expect(cancel).toHaveBeenCalledTimes(1)
    }
  )

  it('turns an unparsable redirect location into an upload error without the source URL', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://[bad' },
        })
    )
    const error = await fetchPublicImage(
      'https://public.test/a.png?X-Amz-Signature=secret',
      { maxBytes: 10, lookup: publicLookup, fetchImpl }
    ).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'FETCH_FAILED' })
    expect(JSON.stringify(error) + String(error)).not.toContain('secret')
  })

  it('gives up when the name lookup does not answer within the header timeout', async () => {
    const fetchImpl = vi.fn()
    await expect(
      fetchPublicImage('https://slow-dns.test/a.png', {
        maxBytes: 10,
        lookup: () => new Promise<string>(() => undefined),
        fetchImpl,
        headersTimeoutMs: 20,
      })
    ).rejects.toMatchObject({ code: 'FETCH_FAILED' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives up when the server does not answer within the header timeout', async () => {
    const fetchImpl = vi.fn(
      (_url: URL, init: { signal: AbortSignal }) =>
        new Promise<Response>((_, reject) => {
          init.signal.addEventListener('abort', () =>
            // fetch처럼 abort 사유(타임아웃 오류)를 그대로 거절 사유로 넘긴다.
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            reject(init.signal.reason)
          )
        })
    )
    await expect(
      fetchPublicImage('https://public.test/a.png', {
        maxBytes: 10,
        lookup: publicLookup,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        headersTimeoutMs: 20,
      })
    ).rejects.toMatchObject({ code: 'FETCH_FAILED' })
  })
})
