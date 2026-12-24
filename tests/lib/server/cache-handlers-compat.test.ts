import { createRequire } from 'node:module'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)

describe('Next.js 16.3 custom cache handler contracts', () => {
  it('loads the incremental Redis handler against the installed Next version', () => {
    const IncrementalRedisCacheHandler = require('../../../lib/server/cache/handlers/incremental-redis-cache-handler.cjs')

    expect(typeof IncrementalRedisCacheHandler).toBe('function')
    expect(typeof IncrementalRedisCacheHandler.prototype.get).toBe('function')
    expect(typeof IncrementalRedisCacheHandler.prototype.set).toBe('function')
    expect(typeof IncrementalRedisCacheHandler.prototype.revalidateTag).toBe(
      'function'
    )
  })

  it('loads the Cache Components remote handler contract', () => {
    const remoteCacheHandler = require('../../../lib/server/cache/handlers/remote-cache-handler.cjs')

    for (const method of [
      'get',
      'set',
      'refreshTags',
      'getExpiration',
      'updateTags',
    ]) {
      expect(typeof remoteCacheHandler[method], method).toBe('function')
    }
  })
})

describe('Redis entry invalidation tags', () => {
  const {
    entryInvalidationTags,
  } = require('../../../lib/server/cache/handlers/redis-shared.cjs')

  it('checks entry tags even when the request carries path soft tags', () => {
    // updateTag('project:list:en')가 경로 태그가 붙은 요청에서도 항목을 만료시켜야 한다.
    expect(
      entryInvalidationTags(
        ['_N_T_/en/project/6th'],
        ['project:list:en', 'project:generation:6th:en']
      )
    ).toEqual([
      'project:list:en',
      'project:generation:6th:en',
      '_N_T_/en/project/6th',
    ])
  })

  it('handles missing tag lists and drops duplicates and blanks', () => {
    expect(entryInvalidationTags([], undefined)).toEqual([])
    expect(entryInvalidationTags(undefined, ['a', 'a', ''])).toEqual(['a'])
    expect(entryInvalidationTags(['a', 'b'], ['b'])).toEqual(['b', 'a'])
  })
})

describe('Redis tag state status (matches Next tags-manifest rules)', () => {
  const {
    tagStateStatus,
  } = require('../../../lib/server/cache/handlers/redis-shared.cjs')
  const now = 1_000_000

  it('expires only when the deadline has passed after the entry was built', () => {
    expect(tagStateStatus([{ expired: now - 10 }], now - 20, now)).toBe(
      'expired'
    )
    // 항목이 만료 이후에 만들어졌으면 만료가 아니다.
    expect(tagStateStatus([{ expired: now - 10 }], now - 5, now)).toBe('fresh')
  })

  it('does not treat a future expire from revalidateTag(..., "max") as expired', () => {
    const backgroundRevalidation = {
      stale: now - 10,
      expired: now + 31_536_000,
    }
    expect(tagStateStatus([backgroundRevalidation], now - 20, now)).toBe(
      'stale'
    )
    expect(tagStateStatus([backgroundRevalidation], now - 5, now)).toBe('fresh')
  })

  it('prefers expired over stale across tags and ignores missing states', () => {
    expect(
      tagStateStatus(
        [null, { stale: now - 1 }, { expired: now }],
        now - 20,
        now
      )
    ).toBe('expired')
    expect(tagStateStatus([null, undefined], now - 20, now)).toBe('fresh')
  })
})

describe('Redis entry expiry', () => {
  const {
    DEFAULT_ENTRY_TTL_SECONDS,
    NOT_FOUND_ENTRY_TTL_SECONDS,
    expireToSetOptions,
    responseEntrySetOptions,
  } = require('../../../lib/server/cache/handlers/redis-shared.cjs')

  it('turns a cache life expire into a Redis EX option', () => {
    expect(expireToSetOptions(7200)).toEqual({ EX: 7200 })
    expect(expireToSetOptions(1.2)).toEqual({ EX: 2 })
  })

  it('gives entries without a usable expire a finite default lifetime', () => {
    const finite = { EX: DEFAULT_ENTRY_TTL_SECONDS }

    expect(DEFAULT_ENTRY_TTL_SECONDS).toBe(60 * 60 * 24 * 7)
    expect(expireToSetOptions(undefined)).toEqual(finite)
    expect(expireToSetOptions(0)).toEqual(finite)
    expect(expireToSetOptions(Number.POSITIVE_INFINITY)).toEqual(finite)
    expect(expireToSetOptions(0xfffffffe)).toEqual(finite)
  })

  it('keeps 404 responses only briefly, whatever lifetime the route reports', () => {
    const brief = { EX: NOT_FOUND_ENTRY_TTL_SECONDS }

    expect(NOT_FOUND_ENTRY_TTL_SECONDS).toBeLessThanOrEqual(300)
    expect(
      responseEntrySetOptions({ kind: 'APP_ROUTE', status: 404 }, undefined)
    ).toEqual(brief)
    expect(
      responseEntrySetOptions({ kind: 'APP_PAGE', status: 404 }, 2_592_000)
    ).toEqual(brief)
    expect(
      responseEntrySetOptions({ kind: 'APP_ROUTE', status: 200 }, undefined)
    ).toEqual({ EX: DEFAULT_ENTRY_TTL_SECONDS })
    expect(
      responseEntrySetOptions({ kind: 'APP_PAGE', status: 200 }, 7200)
    ).toEqual({ EX: 7200 })
    expect(responseEntrySetOptions(null, undefined)).toEqual({
      EX: DEFAULT_ENTRY_TTL_SECONDS,
    })
  })
})

describe('Redis incremental cache handler', () => {
  const handlersDir = path.resolve(
    __dirname,
    '../../../lib/server/cache/handlers'
  )
  const handlerPath = path.join(
    handlersDir,
    'incremental-redis-cache-handler.cjs'
  )
  const sharedPath = path.join(handlersDir, 'redis-shared.cjs')
  const redisPath = require.resolve('redis', { paths: [handlersDir] })
  const sets: { key: string; options: unknown }[] = []
  const fakeClient = {
    on: () => fakeClient,
    connect: () => Promise.resolve(),
    set: (key: string, _value: string, options: unknown) => {
      sets.push({ key, options })
      return Promise.resolve('OK')
    },
  }
  let previousRedisUrl: string | undefined
  let previousRedisModule: NodeJS.Module | undefined

  beforeAll(() => {
    previousRedisUrl = process.env.REDIS_URL
    previousRedisModule = require.cache[redisPath]
    process.env.REDIS_URL = 'redis://fake:6379'
    require.cache[redisPath] = {
      id: redisPath,
      filename: redisPath,
      loaded: true,
      exports: { createClient: () => fakeClient },
    } as unknown as NodeJS.Module
    delete require.cache[sharedPath]
    delete require.cache[handlerPath]
  })

  afterAll(() => {
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL
    else process.env.REDIS_URL = previousRedisUrl
    if (previousRedisModule) require.cache[redisPath] = previousRedisModule
    else delete require.cache[redisPath]
    delete require.cache[sharedPath]
    delete require.cache[handlerPath]
  })

  it('never stores a response entry without a Redis TTL', async () => {
    const Handler = require(handlerPath)
    const handler = new Handler({})

    // 캐시 수명을 정하지 않은 라우트 응답: Next가 expire를 주지 않는다.
    await handler.set(
      '/en/project/x/made-up/opengraph-image-1a2b3c/a',
      { kind: 'APP_ROUTE', status: 404, body: Buffer.from('Not Found') },
      { cacheControl: { revalidate: false, expire: undefined } }
    )
    await handler.set(
      '/en/member/25-26/opengraph-image-1a2b3c.png',
      { kind: 'APP_ROUTE', status: 200, body: Buffer.from('png') },
      { cacheControl: { revalidate: false, expire: undefined } }
    )
    await handler.set(
      'fetch-cache-key',
      { kind: 'FETCH', data: { status: 200, body: '' }, revalidate: 60 },
      { fetchCache: true }
    )

    expect(sets.map(({ options }) => options)).toEqual([
      { EX: 60 },
      { EX: 60 * 60 * 24 * 7 },
      { EX: 60 * 60 * 24 * 7 },
    ])
  })
})
