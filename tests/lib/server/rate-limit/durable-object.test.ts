// @vitest-environment node
/** 진짜 workerd에서 도는 Durable Object. 규칙 자체는 windows.test.ts가 확인한다. */
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const load = async (file: string) =>
  stripTypeScriptTypes(
    await readFile(`lib/server/rate-limit/${file}.ts`, 'utf8')
  ).replace("'./windows'", "'./windows.js'")

// 저장소를 들여다보고 객체를 강제로 끝내는 메서드만 더한다.
const WORKER = `
import { RateLimiter } from './durable-object.js'
export class Probe extends RateLimiter {
  stored() { return [...this.ctx.storage.kv.list()].length }
  crash() { this.ctx.abort('test') }
}
export default { async fetch(request, env) {
  const { key, method, args, times = 1 } = await request.json()
  const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(key))
  const results = await Promise.allSettled(Array.from({ length: times }, () => stub[method](...args)))
  return Response.json(results.map((result) => result.value ?? null))
} }`

let miniflare: Miniflare

beforeAll(async () => {
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: '2026-12-20',
      modules: [
        { type: 'ESModule', path: 'main.js', contents: WORKER },
        {
          type: 'ESModule',
          path: 'durable-object.js',
          contents: await load('durable-object'),
        },
        {
          type: 'ESModule',
          path: 'windows.js',
          contents: await load('windows'),
        },
      ],
      durableObjects: {
        RATE_LIMITER: { className: 'Probe', useSQLite: true },
      },
    })
  )
  await miniflare.ready
}, 60_000)

afterAll(() => miniflare.dispose())

async function call<T>(
  key: string,
  method: string,
  args: unknown[] = [],
  times = 1
): Promise<T[]> {
  const response = await miniflare.dispatchFetch('http://worker.test/', {
    method: 'POST',
    body: JSON.stringify({ key, method, args, times }),
  })
  return (await response.json()) as T[]
}

type Decision = { allowed: boolean }
const windows = (limit: number, windowMs: number) => [
  [{ name: 'all', limit, windowMs, cost: 1 }],
]
const allowed = (decisions: Decision[]) =>
  decisions.filter((decision) => decision.allowed).length

describe('RateLimiter on workerd', () => {
  it('lets exactly the limit through when requests arrive together', async () => {
    expect(
      allowed(await call('together', 'consume', windows(5, 60_000), 40))
    ).toBe(5)
    expect(allowed(await call('other', 'consume', windows(5, 60_000)))).toBe(1)
  })

  it('still counts after the object was restarted', async () => {
    await call('restart', 'consume', windows(2, 60_000), 3)
    await call('restart', 'crash')
    expect(allowed(await call('restart', 'consume', windows(2, 60_000)))).toBe(
      0
    )
  })

  it('remembers when a limit was reached', async () => {
    const before = Date.now()
    await call('rejected', 'consume', windows(1, 60_000))
    expect(await call('rejected', 'lastRejectedAt')).toEqual([null])
    await call('rejected', 'consume', windows(1, 60_000))
    const [at] = await call<number>('rejected', 'lastRejectedAt')
    expect(at).toBeGreaterThanOrEqual(before - 1_000)
  })

  // 다녀간 주소마다 객체가 남으면 저장량이 계속 는다.
  it('deletes what it stored once every window ended', async () => {
    await call('gone', 'consume', windows(5, 300))
    expect(await call('gone', 'stored')).toEqual([1])
    await expect
      .poll(() => call('gone', 'stored'), { timeout: 10_000, interval: 200 })
      .toEqual([0])
  })
})
