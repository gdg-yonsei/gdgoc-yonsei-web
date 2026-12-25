import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { consumeShared, createRateLimiter } from '@/lib/server/rate-limit'

afterEach(() => vi.restoreAllMocks())

const options = { limit: 2, windowMs: 60_000 }

describe('createRateLimiter', () => {
  it('counts one key across limiters with the same name', async () => {
    const [one, other] = [
      createRateLimiter('same', options),
      createRateLimiter('same', options),
    ]
    expect(await one.consume('k', 1)).toBe(true)
    expect(await other.consume('k', 1)).toBe(true)
    expect(await one.consume('k', 1)).toBe(false)
    expect(await createRateLimiter('else', options).consume('k', 1)).toBe(true)
  })

  // 로그인과 등록이 한도 없이 열리면 안 되고, 제한기 때문에 모두 멈춰도 안 된다.
  it('keeps the same limit in memory while the shared limiter is down', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(env.RATE_LIMITER, 'get').mockImplementation(() => {
      throw new Error('Durable Object is overloaded')
    })
    const limiter = createRateLimiter('down', options)
    expect(await limiter.consume('k', 1)).toBe(true)
    expect(await limiter.consume('k', 1)).toBe(true)
    expect(await limiter.consume('k', 1)).toBe(false)
    expect(await limiter.consume('someone else', 1)).toBe(true)
    expect(log).toHaveBeenCalled()
  })

  it('never hands the visitor address to the object', async () => {
    const get = vi.spyOn(env.RATE_LIMITER, 'get')
    const named = vi
      .spyOn(env.RATE_LIMITER, 'idFromName')
      .mockReturnValue({ toString: () => 'hashed' } as DurableObjectId)
    await consumeShared('scope', '203.0.113.9', [])
    expect(named).toHaveBeenCalledWith('scope:203.0.113.9')
    expect(get.mock.calls[0]![0].toString()).toBe('hashed')
  })
})
