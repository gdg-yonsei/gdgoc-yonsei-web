import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { claimMaintenanceSlot, runDailyMaintenance } = vi.hoisted(() => ({
  claimMaintenanceSlot: vi.fn(() => true),
  runDailyMaintenance: vi.fn(async () => {}),
}))

vi.mock('@/lib/server/admin-route-exists', () => ({
  hasApprovedSession: vi.fn(async () => false),
}))
vi.mock('@/lib/server/analytics/collect/retention', () => ({
  claimMaintenanceSlot,
}))
vi.mock('@/lib/server/maintenance', () => ({ runDailyMaintenance }))

import {
  handleCollectRequest,
  type CollectDependencies,
} from '@/lib/server/analytics/collect/handle-collect'
import { createConcurrencyLimiter } from '@/lib/server/analytics/concurrency'
import { MAX_BODY_BYTES } from '@/lib/analytics/constants'

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'

const batch = {
  events: [
    {
      type: 'page_view',
      ageMs: 0,
      pageViewId: '9f1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e33',
      sessionId: '0b6f4a0e-3d0c-4a43-9a51-7b0b3c2f8e11',
      visitorId: '6a0c2d84-5b8e-4d4f-a1a3-2f9e7c5b1d22',
      isNewVisitor: true,
      isSessionStart: true,
      sequence: 1,
      path: '/ko',
      isNotFound: false,
    },
  ],
}

function request(
  body: string = JSON.stringify(batch),
  headers: Record<string, string> = {}
) {
  return new NextRequest('https://gdgoc.yonsei.ac.kr/api/pulse', {
    method: 'POST',
    body,
    headers: {
      origin: 'https://gdgoc.yonsei.ac.kr',
      'user-agent': CHROME,
      'x-forwarded-for': '203.0.113.7, 10.0.0.1',
      ...headers,
    },
  })
}

function dependencies(
  overrides: Partial<CollectDependencies> = {}
): CollectDependencies {
  return {
    store: vi.fn(async () => {}),
    rateLimiter: { consume: vi.fn(() => true) },
    globalRateLimiters: [{ consume: vi.fn(() => true) }],
    byteLimiters: {
      address: { consume: vi.fn(() => true) },
      site: { consume: vi.fn(() => true) },
    },
    storage: { isFull: vi.fn(async () => false), noteDropped: vi.fn() },
    slots: createConcurrencyLimiter({ limit: 2, maxWaiting: 2 }),
    isInternal: vi.fn(async () => false),
    now: () => new Date('2026-10-14T05:00:00.000Z'),
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('handleCollectRequest', () => {
  it('stores a valid same-origin batch and answers 204', async () => {
    const deps = dependencies()
    const response = await handleCollectRequest(request(), deps)

    expect(response.status).toBe(204)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(deps.rateLimiter.consume).toHaveBeenCalledWith('203.0.113.7', 1)
    expect(deps.store).toHaveBeenCalledWith(
      batch.events,
      expect.objectContaining({
        siteHost: 'gdgoc.yonsei.ac.kr',
        userAgent: { deviceType: 'desktop', browser: 'Chrome', os: 'Windows' },
      })
    )
    expect(runDailyMaintenance).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'a foreign origin',
      request(undefined, { origin: 'https://evil.example' }),
    ],
    ['a bot user agent', request(undefined, { 'user-agent': 'curl/8.9.1' })],
    ['invalid JSON', request('{not json')],
    ['a schema violation', request(JSON.stringify({ events: [] }))],
    [
      'an oversized body',
      request(JSON.stringify({ ...batch, pad: 'x'.repeat(17_000) })),
    ],
  ])('drops %s with 204', async (_label, incoming) => {
    const deps = dependencies()
    const response = await handleCollectRequest(incoming, deps)
    expect(response.status).toBe(204)
    expect(deps.store).not.toHaveBeenCalled()
  })

  it('accepts a missing Origin only for same-origin fetch metadata', async () => {
    const deps = dependencies()
    await handleCollectRequest(
      request(undefined, { origin: '', 'sec-fetch-site': 'same-origin' }),
      deps
    )
    expect(deps.store).toHaveBeenCalledTimes(1)
  })

  it('drops the batch when the rate limit is exceeded', async () => {
    const deps = dependencies({ rateLimiter: { consume: vi.fn(() => false) } })
    await handleCollectRequest(request(), deps)
    expect(deps.store).not.toHaveBeenCalled()
  })

  it('resolves the internal flag lazily and once', async () => {
    const isInternal = vi.fn(async () => true)
    const store = vi.fn<CollectDependencies['store']>(
      async (_events, context) => {
        await expect(context.resolveIsInternal()).resolves.toBe(true)
        await expect(context.resolveIsInternal()).resolves.toBe(true)
      }
    )
    await handleCollectRequest(request(), dependencies({ isInternal, store }))
    expect(isInternal).toHaveBeenCalledTimes(1)
  })

  it('treats a failing internal check as external traffic', async () => {
    const store = vi.fn<CollectDependencies['store']>(
      async (_events, context) => {
        await expect(context.resolveIsInternal()).resolves.toBe(false)
      }
    )
    await handleCollectRequest(
      request(),
      dependencies({
        isInternal: vi.fn(async () => Promise.reject(new Error('db down'))),
        store,
      })
    )
    expect(store).toHaveBeenCalledTimes(1)
  })

  it('answers 204 even when storing fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await handleCollectRequest(
      request(),
      dependencies({
        store: vi.fn(async () => Promise.reject(new Error('db down'))),
      })
    )
    expect(response.status).toBe(204)
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('stops reading a body without Content-Length once it passes the limit', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(4 * 1024))
    let pulled = 0
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1
          if (pulled > 1_000) controller.close()
          else controller.enqueue(chunk)
        },
      },
      { highWaterMark: 0 }
    )
    const incoming = new NextRequest('https://gdgoc.yonsei.ac.kr/api/pulse', {
      method: 'POST',
      body,
      duplex: 'half',
      headers: { origin: 'https://gdgoc.yonsei.ac.kr', 'user-agent': CHROME },
    })
    const deps = dependencies()

    const response = await handleCollectRequest(incoming, deps)

    expect(response.status).toBe(204)
    expect(deps.store).not.toHaveBeenCalled()
    expect(pulled * chunk.byteLength).toBeLessThan(MAX_BODY_BYTES * 2)
  })

  // 방문자가 보낸 X-Forwarded-For는 프록시가 붙인 주소 앞에 남는다. 앞의 값을 키로 쓰면 한도를 피할 수 있다.
  it('limits by the address the proxy saw, not one the visitor sent', async () => {
    const deps = dependencies()
    await handleCollectRequest(
      request(undefined, {
        'x-forwarded-for': '198.51.100.1, 203.0.113.7, 10.0.0.1',
      }),
      deps
    )
    expect(deps.rateLimiter.consume).toHaveBeenCalledWith('203.0.113.7', 1)
  })

  it('limits IPv6 clients by their /64 prefix', async () => {
    const deps = dependencies()
    await handleCollectRequest(
      request(undefined, {
        'x-forwarded-for': '2001:db8:1:2:aaaa:bbbb:cccc:dddd, 10.0.0.1',
      }),
      deps
    )
    expect(deps.rateLimiter.consume).toHaveBeenCalledWith(
      '2001:db8:1:2::/64',
      1
    )
  })

  it('drops the batch when the site-wide limit is exceeded', async () => {
    const overall = { consume: vi.fn(() => false) }
    const deps = dependencies({ globalRateLimiters: [overall] })
    await handleCollectRequest(request(), deps)
    expect(overall.consume).toHaveBeenCalledWith('all', 1)
    expect(deps.store).not.toHaveBeenCalled()
  })

  // 전체 한도가 차면 실제 방문도 조용히 버려진다. 운영자가 로그로 알 수 있어야 한다.
  it('logs the site-wide limit at most once per minute', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const at = (time: string) =>
      dependencies({
        globalRateLimiters: [{ consume: vi.fn(() => false) }],
        now: () => new Date(time),
      })
    await handleCollectRequest(request(), at('2030-01-01T00:00:00Z'))
    await handleCollectRequest(request(), at('2030-01-01T00:00:59Z'))
    expect(warn).toHaveBeenCalledTimes(1)
    await handleCollectRequest(request(), at('2030-01-01T00:01:01Z'))
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  // 이벤트 수는 적어도 긴 값으로 채우면 하루에 1GB가 넘게 쌓였다.
  it('charges a site-wide byte budget and tells the admin page when it is used up', async () => {
    const site = { consume: vi.fn(() => false) }
    const deps = dependencies({
      byteLimiters: { address: { consume: () => true }, site },
    })
    await handleCollectRequest(request(), deps)
    expect(site.consume).toHaveBeenCalledWith(
      'all',
      JSON.stringify(batch.events).length * 2 + 400
    )
    expect(deps.store).not.toHaveBeenCalled()
    expect(deps.storage.noteDropped).toHaveBeenCalledTimes(1)
  })

  // 한 주소가 사이트 전체의 하루치를 다 쓰면 모든 방문 기록이 멈춘다.
  it('stops one address before it can use up the budget of the whole site', async () => {
    const byteLimiters = {
      address: { consume: vi.fn(() => false) },
      site: { consume: vi.fn(() => true) },
    }
    const deps = dependencies({ byteLimiters })
    await handleCollectRequest(request(), deps)
    expect(byteLimiters.address.consume).toHaveBeenCalledWith(
      '203.0.113.7',
      expect.any(Number)
    )
    expect(byteLimiters.site.consume).not.toHaveBeenCalled()
    expect(deps.store).not.toHaveBeenCalled()
  })

  it('charges only what the schema keeps', async () => {
    const costOf = async (body: object) => {
      const deps = dependencies()
      await handleCollectRequest(request(JSON.stringify(body)), deps)
      return vi.mocked(deps.byteLimiters.site.consume).mock.calls[0]![1]
    }
    const [event] = batch.events
    const plain = await costOf(batch)
    await expect(
      costOf({
        junk: 'x'.repeat(5_000),
        events: [{ ...event, junk: 'x'.repeat(5_000) }],
      })
    ).resolves.toBe(plain)
  })

  it('stops storing but keeps cleaning up when the tables are full', async () => {
    const deps = dependencies({
      storage: { isFull: vi.fn(async () => true), noteDropped: vi.fn() },
    })
    const response = await handleCollectRequest(request(), deps)
    expect(response.status).toBe(204)
    expect(deps.store).not.toHaveBeenCalled()
    expect(claimMaintenanceSlot).toHaveBeenCalled()
  })

  it('does not charge the site-wide limit for a batch its address may not send', async () => {
    const overall = { consume: vi.fn(() => true) }
    await handleCollectRequest(
      request(),
      dependencies({
        rateLimiter: { consume: vi.fn(() => false) },
        globalRateLimiters: [overall],
      })
    )
    expect(overall.consume).not.toHaveBeenCalled()
  })

  it('stores at most a fixed number of batches at once and drops the overflow', async () => {
    let running = 0
    let peak = 0
    const finish: Array<() => void> = []
    const store = vi.fn<CollectDependencies['store']>(async () => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise<void>((resolve) => finish.push(resolve))
      running -= 1
    })
    const deps = dependencies({ store })

    const responses = Array.from({ length: 6 }, () =>
      handleCollectRequest(request(), deps)
    )
    await vi.waitFor(() => expect(store).toHaveBeenCalledTimes(2))
    // 2개가 저장 중이고 2개가 기다린다. 나머지 2개는 바로 버려진다.
    while (finish.length > 0 || running > 0) {
      finish.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    expect((await Promise.all(responses)).map((r) => r.status)).toEqual(
      Array.from({ length: 6 }, () => 204)
    )
    expect(peak).toBe(2)
    expect(store).toHaveBeenCalledTimes(4)
  })
})
