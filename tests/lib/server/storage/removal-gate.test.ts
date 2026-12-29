// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import { emptyTables, failQueries, getTestDb } from '@/tests/helpers/d1-test-db'

// 옛 사이트와 나눠 쓰는 운영 버킷에서는, 확인된 마지막 복사본이 D1에 있기 전까지 R2에 지우거나 고치는 요청이 하나도
// 나가지 않아야 한다. R2로 나가는 명령만 가짜로 받아 센다.
vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
const r2 = vi.hoisted(() => ({
  send: vi.fn<(command: object) => Promise<object>>(),
}))
vi.mock('@/lib/server/storage/r2-client', () => ({ r2Client: r2 }))
const env = vi.hoisted(() => ({ bucket: 'gdgoc-yonsei' }))
vi.mock('@/lib/server/env', () => ({
  getR2BucketEnv: () => ({ R2_BUCKET_NAME: env.bucket }),
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))

import { isNull, sql } from 'drizzle-orm'
import { maintenanceTasks } from '@/db/schema/maintenance-tasks'
import { mcpImageUpload } from '@/db/schema/mcp-image-upload'
import { users } from '@/db/schema/users'
import { completionMark } from '@/scripts/migrate/transfer'

const { db } = await getTestDb()
const HOUR = 60 * 60 * 1000
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const KEY = 'projects/4ef0a326-52ec-4da5-b204-9a67c7332a0f.webp'
const sent = () =>
  r2.send.mock.calls.map(([command]) => command.constructor.name)

async function load() {
  // 표시를 봤다는 기억이 테스트 사이에 남지 않게 한다.
  vi.resetModules()
  return {
    ...(await import('@/lib/server/storage/removal-gate')),
    ...(await import('@/lib/server/storage/r2')),
    ...(await import('@/lib/server/services/admin/images/lifecycle')),
  }
}

const url = (key: string) => `https://cdn.example/${key}`
const deleted = () =>
  r2.send.mock.calls
    .map(([command]) => command as { input: { Key: string } })
    .filter((command) => command.constructor.name === 'DeleteObjectCommand')
    .map((command) => command.input.Key)

async function markComplete() {
  const mark = completionMark(
    { tables: [], problems: [], ties: [], marked: false },
    new Date()
  )
  await db.run(sql.raw(mark!))
}

beforeEach(async () => {
  env.bucket = 'gdgoc-yonsei'
  r2.send.mockReset().mockResolvedValue({})
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await emptyTables()
})

describe('without the completion mark', () => {
  it('sends no delete or overwrite to the production bucket', async () => {
    const images = await load()
    await expect(images.deleteImage(KEY)).rejects.toThrow('locked')
    await expect(
      images.replaceImage(KEY, new Uint8Array(1), {
        etag: '"e"',
        contentType: 'image/webp',
      })
    ).rejects.toThrow('locked')
    // 저장·삭제를 마친 뒤의 정리는 사용자의 작업을 실패시키지 않는다.
    expect(await images.deleteImages([KEY, KEY])).toBe(true)
    await images.deleteRemovedImages({
      previousImages: [`https://cdn.example/${KEY}`],
      nextImages: [],
      prefix: 'projects',
      findReferencedKeys: () => Promise.resolve(new Set()),
    })
    expect(sent()).toEqual([])
  })

  it('logs how many images were kept, without their keys', async () => {
    const images = await load()
    await images.deleteImages([KEY, KEY])
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls)
    expect(logged).toContain('imageKeyCount')
    expect(logged).not.toContain(KEY)
  })

  it('still copies an image to a new key', async () => {
    const images = await load()
    await images.copyImage(KEY, 'projects/new.webp', {
      etag: '"e"',
      contentType: 'image/webp',
    })
    expect(sent()).toEqual(['CopyObjectCommand'])
  })

  it('does not count an unfinished mark', async () => {
    await db.insert(maintenanceTasks).values({ name: 'postgres-copy' })
    expect(await (await load()).mayRemoveImages()).toBe(false)
  })

  it('stays closed when the mark cannot be read, and opens once it can', async () => {
    await markComplete()
    const { mayRemoveImages } = await load()
    const restore = failQueries(/maintenance_tasks/)
    expect(await mayRemoveImages()).toBe(false)
    restore()
    expect(await mayRemoveImages()).toBe(true)
  })
})

// 지운 사진은 공개 주소에서도 없어져야 한다. 막혀 있는 동안 지운 것은 표시가 생긴 뒤 업로드 정리가 이어서 지운다.
describe('images removed while the bucket is locked', () => {
  const PHOTO = 'users/u1/4ef0a326-52ec-4da5-b204-9a67c7332a0f.webp'
  const REPLACED = 'sessions/4ef0a326-52ec-4da5-b204-9a67c7332a0f.webp'

  it.each([0, HOUR])(
    'are deleted by the cleanup once the mark is there, %i ms later',
    async (wait) => {
      const images = await load()
      expect(await images.deleteImages([KEY, PHOTO])).toBe(true)
      await images.deleteRemovedImages({
        previousImages: [url(REPLACED)],
        nextImages: [],
        prefix: 'sessions',
        findReferencedKeys: () => Promise.resolve(new Set()),
      })
      await images.cleanUpAllAbandonedUploads(new Date(Date.now() + 1000))
      expect(sent()).toEqual([])

      await markComplete()
      await images.cleanUpAllAbandonedUploads(
        new Date(Date.now() + 1000 + wait)
      )
      expect(deleted().sort()).toEqual([KEY, REPLACED, PHOTO].sort())
      const open = await db
        .select()
        .from(mcpImageUpload)
        .where(isNull(mcpImageUpload.rejectedAt))
      // 15분이 안 된 기록은 다른 업로드와 똑같이 다음 정리가 닫는다.
      expect(open).toHaveLength(wait ? 0 : 3)
    }
  )

  it('are kept when a row uses them again', async () => {
    const images = await load()
    await images.deleteImages([PHOTO])
    await db.insert(users).values({
      id: 'u1',
      name: 'A',
      email: 'a@example.com',
      image: url(PHOTO),
    })
    await markComplete()
    r2.send.mockImplementation(async (command) =>
      command.constructor.name === 'GetObjectCommand'
        ? { Body: { transformToByteArray: async () => PNG } }
        : { ContentLength: 8, ETag: '"e"' }
    )
    await images.cleanUpAllAbandonedUploads(new Date(Date.now() + HOUR))
    expect(deleted()).toEqual([])
  })

  it('are not recorded when a row still uses them', async () => {
    const images = await load()
    await images.deleteRemovedImages({
      previousImages: [url(KEY)],
      nextImages: [],
      prefix: 'projects',
      findReferencedKeys: (keys) => Promise.resolve(new Set(keys)),
    })
    expect(await db.select().from(mcpImageUpload)).toEqual([])
  })

  it('are found again when their upload record was already closed', async () => {
    const old = new Date(Date.now() - 24 * HOUR)
    await db.insert(mcpImageUpload).values({
      kind: 'copy',
      objectKey: KEY,
      createdAt: old,
      expiresAt: old,
      completedAt: old,
      claimedAt: old,
      rejectedAt: old,
    })
    const images = await load()
    await images.deleteImages([KEY])
    await images.deleteImages([KEY])
    await markComplete()
    await images.cleanUpAllAbandonedUploads(new Date(Date.now() + 1000))
    expect(deleted()).toEqual([KEY])
  })

  // 열린 기록의 객체는 정리가 이미 맡고 있다. 저장하려고 미뤄 둔 만료를 당기면 안 된다.
  it('leave an open upload record as it is', async () => {
    const expiresAt = new Date(Date.now() + HOUR)
    await db.insert(mcpImageUpload).values({
      kind: 'web',
      objectKey: KEY,
      expiresAt,
      completedAt: new Date(),
    })
    const before = await db.select().from(mcpImageUpload)
    await (await load()).deleteImages([KEY])
    expect(await db.select().from(mcpImageUpload)).toEqual(before)
  })

  // false면 부른 쪽이 키를 로그에 남긴다.
  it('are reported as not removed when they cannot be recorded', async () => {
    const images = await load()
    const restore = failQueries(/mcp_image_upload/)
    expect(await images.deleteImages([KEY])).toBe(false)
    restore()
  })
})

describe('with the row that verify --final writes', () => {
  it('deletes and overwrites again, and reads the mark once', async () => {
    const images = await load()
    // 표시가 생기기 전에 물어본 isolate도 새로 뜨지 않고 풀린다.
    expect(await images.mayRemoveImages()).toBe(false)
    await markComplete()
    await images.deleteImage(KEY)
    await emptyTables()
    expect(await images.deleteImages([KEY])).toBe(true)
    expect(sent()).toEqual(['DeleteObjectCommand', 'DeleteObjectsCommand'])
  })
})

it('leaves other buckets alone', async () => {
  env.bucket = 'gdgoc-yonsei-dev'
  const images = await load()
  await images.deleteImage(KEY)
  expect(sent()).toEqual(['DeleteObjectCommand'])
})
