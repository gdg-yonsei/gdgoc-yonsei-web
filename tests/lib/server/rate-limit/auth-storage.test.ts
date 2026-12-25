import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authRateLimitStorage } from '@/lib/server/rate-limit/auth-storage'

afterEach(() => vi.restoreAllMocks())

const rule = { window: 10, max: 3 }
const consume = (key: string) => authRateLimitStorage.consume(key, rule)

describe('authRateLimitStorage', () => {
  it('allows max requests per address and path, then says when to retry', async () => {
    for (let i = 0; i < 3; i += 1) {
      expect(await consume('203.0.113.1|/sign-in/social')).toEqual({
        allowed: true,
        retryAfter: null,
      })
    }
    const refused = await consume('203.0.113.1|/sign-in/social')
    expect(refused.allowed).toBe(false)
    expect(refused.retryAfter).toBeGreaterThan(0)
    expect(refused.retryAfter).toBeLessThanOrEqual(10)

    expect((await consume('203.0.113.1|/get-session')).allowed).toBe(true)
    expect((await consume('203.0.113.2|/sign-in/social')).allowed).toBe(true)
  })

  // 경로는 부르는 쪽이 짓는다. 경로마다 객체가 생기면 저장소를 마음대로 늘릴 수 있다.
  it('uses one object per address, whatever paths it asks for', async () => {
    const named = vi.spyOn(env.RATE_LIMITER, 'idFromName')
    await consume('203.0.113.3|/a')
    await consume('203.0.113.3|/b|c')
    expect(new Set(named.mock.calls.map(([name]) => name))).toEqual(
      new Set(['auth:203.0.113.3'])
    )
  })

  it('keeps limiting sign-in while the shared limiter is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(env.RATE_LIMITER, 'get').mockImplementation(() => {
      throw new Error('Durable Object is overloaded')
    })
    const answers = []
    for (let i = 0; i < 5; i += 1) {
      answers.push((await consume('203.0.113.4|/sign-in/social')).allowed)
    }
    expect(answers).toEqual([true, true, true, false, false])
  })
})
