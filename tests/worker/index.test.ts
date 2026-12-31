import { describe, expect, it, vi } from 'vitest'

const { runDailyMaintenance, vinextFetch } = vi.hoisted(() => ({
  runDailyMaintenance: vi.fn(async () => {}),
  vinextFetch: vi.fn(),
}))
vi.mock('vinext/server/fetch-handler', () => ({
  default: { fetch: vinextFetch },
  CacheMetadata: 'durable object',
}))
vi.mock('@/lib/server/images/resized-image', () => ({
  resizedImage: async () => new Response('resized'),
}))
vi.mock('@/lib/server/maintenance', () => ({ runDailyMaintenance }))

import * as worker from '@/worker'

const ctx = { waitUntil: vi.fn() }

describe('worker entry', () => {
  it('runs the daily maintenance for the cron time and waits for it', async () => {
    let finish = () => {}
    runDailyMaintenance.mockReturnValueOnce(
      new Promise<void>((resolve) => (finish = resolve))
    )
    const scheduledTime = Date.parse('2026-12-25T18:17:00Z')
    let done = false
    const run = worker.default.scheduled({ scheduledTime }).then(() => {
      done = true
    })
    await vi.waitFor(() =>
      expect(runDailyMaintenance).toHaveBeenCalledWith(new Date(scheduledTime))
    )
    expect(done).toBe(false)
    finish()
    await run
  })

  it('passes requests to vinext and keeps the Response Store exports', async () => {
    const response = new Response('page')
    vinextFetch.mockResolvedValueOnce(response)
    const request = new Request('https://gdgoc.yonsei.ac.kr/ko')
    expect(await worker.default.fetch(request, {}, ctx)).toBe(response)
    expect(vinextFetch).toHaveBeenCalledWith(request, {}, ctx)
    expect(worker).toHaveProperty('CacheMetadata')
  })

  it.each(['gdgoc-preview.moveto.kr', 'gdgoc.moveto.kr'])(
    'keeps every response from %s out of search results',
    async (host) => {
      for (const status of [200, 304, 404, 500]) {
        // fetch가 돌려준 응답처럼 헤더를 고칠 수 없는 응답이다.
        const original = Response.redirect(`https://${host}/ko`, 302)
        vinextFetch.mockResolvedValueOnce(
          status === 200
            ? original
            : new Response(status === 304 ? null : 'body', { status })
        )
        const response = await worker.default.fetch(
          new Request(`https://${host}/ko`),
          {},
          ctx
        )
        expect(response.status).toBe(status === 200 ? 302 : status)
        expect(response.headers.get('X-Robots-Tag')).toContain('noindex')
      }
    }
  )

  it('leaves certificate checks and stricter robots headers as they are', async () => {
    for (const [path, headers] of [
      ['/.well-known/acme-challenge/token', {}],
      ['/.well-known/pki-validation/file.txt', {}],
      ['/admin', { 'X-Robots-Tag': 'noindex, noarchive' }],
    ] as const) {
      const response = new Response('body', { headers })
      vinextFetch.mockResolvedValueOnce(response)
      const request = new Request(`https://gdgoc.moveto.kr${path}`)
      expect(await worker.default.fetch(request, {}, ctx)).toBe(response)
    }
  })

  it('gives the app the visitor address that the old server forwards', async () => {
    vinextFetch.mockResolvedValueOnce(new Response('page'))
    await worker.default.fetch(
      new Request('https://gdgoc.yonsei.ac.kr/ko', {
        headers: {
          'cf-connecting-ip': '198.51.100.7',
          'x-cutover-proxy-secret': 'shared',
          'x-forwarded-for': '203.0.113.9',
        },
      }),
      { CUTOVER_PROXY_SECRET: 'shared' },
      ctx
    )
    const [request] = vinextFetch.mock.lastCall as [Request]
    expect(request.headers.get('cf-connecting-ip')).toBe('203.0.113.9')
    expect(request.headers.has('x-cutover-proxy-secret')).toBe(false)
  })
})

describe('build files', () => {
  const get = async (stored: Response) => {
    vinextFetch.mockReset()
    const assets = { fetch: vi.fn(async () => stored) }
    const request = new Request(
      'https://gdgoc.yonsei.ac.kr/_next/static/chunk-abc.js'
    )
    const response = await worker.default.fetch(
      request,
      { ASSETS: assets },
      ctx
    )
    expect(assets.fetch).toHaveBeenCalledWith(request)
    expect(vinextFetch).not.toHaveBeenCalled()
    return response
  }
  const headers = { 'Cache-Control': 'public, max-age=31536000, immutable' }

  it('passes a stored file on as it is', async () => {
    const stored = new Response('code', { headers })
    expect(await get(stored)).toBe(stored)
  })

  // 배포가 퍼지는 동안 없던 파일을 브라우저가 1년 동안 없는 것으로 기억하지 않게 한다.
  it('does not let a browser remember that a file was missing', async () => {
    const response = await get(new Response(null, { status: 404, headers }))
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
})

// vinext의 이미지 기능은 아무 품질이나 받아 변환을 훨씬 많이 시킬 수 있다. vinext는 `%61` 같은 표기를 풀어서 읽는다.
it.each([
  '/_next/image',
  '/_next/image/',
  '/_vinext/image',
  '/_vinext/image/',
  '/_next/im%61ge',
  '/%5Fnext/image',
])('resizes images for %s itself', async (path) => {
  vinextFetch.mockReset()
  const response = await worker.default.fetch(
    new Request(`https://gdgoc.yonsei.ac.kr${path}?url=%2Fa.png&w=640&q=1`),
    {},
    ctx
  )
  expect(await response.text()).toBe('resized')
  expect(vinextFetch).not.toHaveBeenCalled()
})

it('leaves an address that cannot be decoded to vinext', async () => {
  vinextFetch.mockReset().mockResolvedValue(new Response('bad request'))
  await worker.default.fetch(
    new Request('https://gdgoc.yonsei.ac.kr/_next/image%'),
    {},
    ctx
  )
  expect(vinextFetch).toHaveBeenCalledOnce()
})

it.each(['/_next/image?url=%2Fa.png&w=640&q=75', '/_next/static/chunk-abc.js'])(
  'keeps %s out of search results on every host but the real one',
  async (path) => {
    const robots = async (host: string) => {
      const response = await worker.default.fetch(
        new Request(`https://${host}${path}`),
        { ASSETS: { fetch: async () => new Response('code') } },
        ctx
      )
      return response.headers.get('X-Robots-Tag')
    }
    expect(await robots('gdgoc-preview.moveto.kr')).toContain('noindex')
    expect(await robots('gdgoc.moveto.kr')).toContain('noindex')
    expect(await robots('gdgoc.yonsei.ac.kr')).toBeNull()
  }
)

describe('the CNAME target of the school domain', () => {
  const visit = (url: string, setting: string, method = 'GET') => {
    vinextFetch.mockReset().mockResolvedValue(new Response('page'))
    return worker.default.fetch(
      new Request(url, { method }),
      { ALIAS_REDIRECT: setting },
      ctx
    )
  }

  it('sends visitors to the same page on the real address once switched on', async () => {
    for (const method of ['GET', 'HEAD']) {
      const response = await visit(
        'https://gdgoc.moveto.kr/ko/project?q=a%20b',
        'on',
        method
      )
      expect(response.status).toBe(301)
      expect(response.headers.get('Location')).toBe(
        'https://gdgoc.yonsei.ac.kr/ko/project?q=a%20b'
      )
      // 브라우저가 301을 끝없이 기억하면, 끈 뒤에도 이미 온 방문자를 되돌릴 수 없다.
      expect(response.headers.get('Cache-Control')).toBe('max-age=3600')
    }
    expect(vinextFetch).not.toHaveBeenCalled()
  })

  it.each([
    ['it is switched off', 'https://gdgoc.moveto.kr/ko', 'off', 'GET'],
    ['the request carries a body', 'https://gdgoc.moveto.kr/ko', 'on', 'POST'],
    [
      'a certificate is being checked',
      'https://gdgoc.moveto.kr/.well-known/acme-challenge/token',
      'on',
      'GET',
    ],
    ['it is the real address', 'https://gdgoc.yonsei.ac.kr/ko', 'on', 'GET'],
    ['it is the preview', 'https://gdgoc-preview.moveto.kr/ko', 'on', 'GET'],
  ])('answers itself when %s', async (_, url, setting, method) => {
    expect((await visit(url, setting, method)).status).toBe(200)
  })
})
