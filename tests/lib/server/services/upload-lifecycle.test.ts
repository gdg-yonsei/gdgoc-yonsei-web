// @vitest-environment node
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import {
  emptyTables,
  failQueries,
  getTestDb,
  interleave,
  rows,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

// 한도·임대·참조 확인은 SQL이 맡으므로 모든 마이그레이션을 적용한 로컬 D1에서 실행한다.
// R2와 응답 뒤 실행만 가짜로 바꾼다.
vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const r2 = vi.hoisted(() => ({
  PRESIGNED_UPLOAD_TTL_SECONDS: 900,
  presignSizedImageUpload: vi.fn(),
  headImage: vi.fn(),
  readImageHead: vi.fn(),
  copyImage: vi.fn(),
  deleteImage: vi.fn(),
}))
vi.mock('@/lib/server/storage/r2', () => r2)
const r2Bucket = vi.hoisted(() => ({ name: 'test-bucket' }))
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
  getR2BucketEnv: () => ({ R2_BUCKET_NAME: r2Bucket.name }),
}))

// 응답 뒤로 미룬 정리는 테스트가 원하는 시각으로 직접 돌린다.
const afterResponse = vi.hoisted(() => ({ runAfterResponse: vi.fn() }))
vi.mock('@/lib/server/after-response', () => afterResponse)

import { insertAll, runBatch } from '@/db/batch'
import { announcements } from '@/db/schema/announcements'
import { mcpImageUpload } from '@/db/schema/mcp-image-upload'
import { users } from '@/db/schema/users'
import {
  UPLOAD_BYTES_PER_DAY,
  beginUpload,
  cleanUpAbandonedUploads,
  cleanUpAllAbandonedUploads,
  rejectUpload,
} from '@/lib/server/services/admin/images/lifecycle'
import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import {
  WEB_UPLOADS_PER_HOUR,
  presignWebImageUploads,
} from '@/lib/server/services/admin/images/web-upload'
import {
  claimExpiredUploads,
  markUploadCompleted,
  reserveUploads,
} from '@/lib/server/uploads/upload-records'
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/upload-limits'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HOUR = 60 * 60 * 1000
const url = (key: string) => `https://cdn.example/${key}`
const after = (ms: number) => new Date(Date.now() + ms)

const { db } = await getTestDb()
let userId = ''

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  r2.presignSizedImageUpload.mockResolvedValue('https://r2.example/put')
  r2.deleteImage.mockResolvedValue(undefined)
  r2.headImage.mockResolvedValue({ ContentLength: 100, ETag: '"e"' })
  r2.readImageHead.mockResolvedValue(PNG)
  r2.copyImage.mockResolvedValue(undefined)

  await emptyTables()
  const [user] = await db
    .insert(users)
    .values({
      name: 'Uploader',
      email: `${crypto.randomUUID()}@example.com`,
      role: 'ALUMNUS',
    })
    .returning({ id: users.id })
  userId = user!.id
})

afterEach(() => {
  vi.restoreAllMocks()
})

const actor = () => ({ userId })

async function issueWebUpload(prefix = 'projects', size = 1000) {
  const issued = await presignWebImageUploads(actor(), prefix, [
    { fileName: 'photo.png', type: 'image/png', size },
  ])
  if (!issued.ok) throw new Error(`not issued: ${issued.code}`)
  return issued.data[0]!.fileName
}

async function recordOf(objectKey: string) {
  const [row] = await db
    .select()
    .from(mcpImageUpload)
    .where(eq(mcpImageUpload.objectKey, objectKey))
  return row
}

const run = (statement: string, params: unknown[] = []) =>
  rows(statement, ...params)

async function addProject(columns: Record<string, unknown>) {
  const [generation] = (await run(
    `INSERT INTO "generations" ("startDate", "name") VALUES ('2026-01-01', ?1) RETURNING "id"`,
    [crypto.randomUUID()]
  )) as { id: number }[]
  const names = [
    'id',
    'name',
    'authorId',
    'generationId',
    ...Object.keys(columns),
  ]
  await run(
    `INSERT INTO "projects" (${names.map((name) => `"${name}"`).join(', ')})
     VALUES (${names.map((_, index) => `?${index + 1}`).join(', ')})`,
    [
      crypto.randomUUID(),
      'Project',
      userId,
      generation!.id,
      ...Object.values(columns),
    ]
  )
}

function reserve(
  sizes: (number | null)[],
  limits: { limit?: number; byteLimit?: number } = {}
) {
  return reserveUploads({
    userId,
    kind: 'web',
    uploads: sizes.map((sizeBytes) => ({
      objectKey: `projects/${crypto.randomUUID()}.png`,
      sizeBytes,
    })),
    expiresAt: after(24 * HOUR),
    limit: limits.limit ?? 300,
    windowStart: after(-HOUR),
    byteLimit: limits.byteLimit ?? 1000,
    byteWindowStart: after(-24 * HOUR),
  })
}

describe('web uploads that are never saved', () => {
  it('records the object key and the declared size of each issued URL', async () => {
    const key = await issueWebUpload('users/member-1', 4096)

    expect(key).toMatch(/^users\/member-1\/[0-9a-f-]{36}\.png$/)
    expect(await recordOf(key)).toMatchObject({
      userId,
      kind: 'web',
      sizeBytes: 4096,
    })
  })

  it('writes records that the code before this change never deletes an object for', async () => {
    // 예전 정리는 완료되지 않고 만료된 기록의 객체를 참조 확인 없이 지웠다. 예전 코드로 되돌렸을 때
    // 저장된 웹 이미지가 지워지지 않으려면 웹 기록이 그 조건에 걸리지 않아야 한다.
    const key = await issueWebUpload()
    await db
      .update(mcpImageUpload)
      .set({ expiresAt: after(-HOUR) })
      .where(eq(mcpImageUpload.objectKey, key))

    const claimedByOldCode = await run(
      `SELECT "id" FROM "mcp_image_upload"
       WHERE "completedAt" IS NULL AND "rejectedAt" IS NULL AND "expiresAt" < ?1`,
      [Date.now()]
    )
    expect(claimedByOldCode).toHaveLength(0)
  })

  it('deletes the object once the record expires a day after it was issued', async () => {
    const key = await issueWebUpload()

    // 폼을 열어 둔 동안에는 지우지 않는다.
    await cleanUpAbandonedUploads(after(23 * HOUR))
    expect(r2.deleteImage).not.toHaveBeenCalled()

    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(key)
    expect((await recordOf(key))?.rejectedAt).not.toBeNull()

    // 끝난 기록은 다시 잡지 않는다.
    await cleanUpAbandonedUploads(after(26 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledTimes(1)
  })

  it('runs the cleanup after the response when an upload URL is issued', async () => {
    const stale = await issueWebUpload()
    await db
      .update(mcpImageUpload)
      .set({ expiresAt: after(-HOUR) })
      .where(eq(mcpImageUpload.objectKey, stale))
    afterResponse.runAfterResponse.mockClear()

    await issueWebUpload()
    expect(r2.deleteImage).not.toHaveBeenCalled()
    expect(afterResponse.runAfterResponse).toHaveBeenCalledTimes(1)

    await afterResponse.runAfterResponse.mock.calls[0]![1]()
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(stale)
  })
})

describe('images that are in use', () => {
  it('keeps every expired upload that a saved row still uses', async () => {
    const keys = {
      mainImage: await issueWebUpload(),
      gallery: await issueWebUpload(),
      markdown: await issueWebUpload(),
      summary: await issueWebUpload(),
      demo: await issueWebUpload(),
      session: await issueWebUpload('sessions'),
      sessionBody: await issueWebUpload('sessions'),
      part: await issueWebUpload('sessions'),
      announcement: await issueWebUpload('sessions'),
      profile: await issueWebUpload(`users/${userId}`),
      unused: await issueWebUpload(),
    }
    await addProject({
      mainImage: url(keys.mainImage),
      images: JSON.stringify([url(keys.gallery)]),
      content: `![shot](${url(keys.markdown)})`,
      descriptionKo: `See ${url(keys.summary)}`,
      demoUrl: url(keys.demo),
    })
    await run(
      `INSERT INTO "sessions" ("id", "name", "nameKo", "authorId", "mainImage", "descriptionKo") VALUES (?1, 'S', 'S', ?2, ?3, ?4)`,
      [
        crypto.randomUUID(),
        userId,
        url(keys.session),
        `![slide](${url(keys.sessionBody)})`,
      ]
    )
    await run(`INSERT INTO "parts" ("name", "description") VALUES ('P', ?1)`, [
      `Logo: ${url(keys.part)}`,
    ])
    await db.insert(announcements).values({
      title: 'Notice',
      body: `Poster: ${url(keys.announcement)}`,
    })
    await db
      .update(users)
      .set({ image: url(keys.profile) })
      .where(eq(users.id, userId))

    await cleanUpAbandonedUploads(after(25 * HOUR))

    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(keys.unused)
    // 쓰이는 이미지의 기록도 끝내서 다시 확인하지 않는다.
    await cleanUpAbandonedUploads(after(26 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledTimes(1)
  })

  it('deletes nothing and retries later when the reference check fails', async () => {
    const key = await issueWebUpload()
    const recover = failQueries(/as removed/)

    await cleanUpAbandonedUploads(after(25 * HOUR))

    expect(r2.deleteImage).not.toHaveBeenCalled()
    // "끝남"으로 닫으면 객체가 영영 남는다. 임대만 걸린 채 남아 있어야 한다.
    expect(await recordOf(key)).toMatchObject({ rejectedAt: null })

    recover()
    // 임대(10분)가 끝나기 전에는 다시 잡지 않는다.
    await cleanUpAbandonedUploads(after(25 * HOUR + 5 * 60 * 1000))
    expect(r2.deleteImage).not.toHaveBeenCalled()

    await cleanUpAbandonedUploads(after(25 * HOUR + 11 * 60 * 1000))
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(key)
    expect((await recordOf(key))?.rejectedAt).not.toBeNull()
  })

  it('keeps the record open when the object cannot be deleted', async () => {
    const key = await issueWebUpload()
    r2.deleteImage.mockRejectedValueOnce(new Error('R2 timeout'))

    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect(await recordOf(key)).toMatchObject({ rejectedAt: null })

    await cleanUpAbandonedUploads(after(25 * HOUR + 11 * 60 * 1000))
    expect(r2.deleteImage).toHaveBeenCalledTimes(2)
    expect((await recordOf(key))?.rejectedAt).not.toBeNull()
  })
})

describe('MCP uploads', () => {
  async function completedUpload() {
    const key = `sessions/${crypto.randomUUID()}.png`
    const started = await beginUpload(
      { userId },
      { kind: 'presigned', objectKey: key, sizeBytes: 500, ttlMs: HOUR }
    )
    expect(started.ok).toBe(true)
    expect(await markUploadCompleted(key)).toBe(true)
    return key
  }

  it('deletes a completed upload that nothing uses when its record is two days old', async () => {
    const key = await completedUpload()
    expect(await recordOf(key)).toMatchObject({ sizeBytes: 500 })

    await cleanUpAbandonedUploads(after(47 * HOUR))
    expect(r2.deleteImage).not.toHaveBeenCalled()
    expect(await recordOf(key)).toBeDefined()

    await cleanUpAbandonedUploads(after(49 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(key)
  })

  // 메타데이터를 빼지 못해 거절한 원본이다. 완료로 적혀 있어도 이틀 동안 공개 주소에 두지 않는다.
  it('soon retries a rejected upload whose object could not be deleted', async () => {
    const key = await completedUpload()
    r2.deleteImage.mockRejectedValueOnce(new Error('R2 timeout'))
    await rejectUpload({ objectKey: key }, key)

    await cleanUpAbandonedUploads(after(60 * 1000))
    expect(r2.deleteImage).toHaveBeenCalledTimes(2)
  })

  // 업로드 URL은 15분 동안 살아 있어, 지운 뒤에도 같은 키에 다시 올릴 수 있다. 바로 닫으면 그 파일을 아무도 지우지 않는다.
  it('deletes a rejected upload again after its upload URL has expired', async () => {
    const key = `projects/${crypto.randomUUID()}.png`
    await beginUpload(
      { userId },
      { kind: 'presigned', objectKey: key, sizeBytes: 10, ttlMs: HOUR }
    )
    await rejectUpload({ objectKey: key }, key)
    // 같은 토큰으로 다시 완료해 다시 쓰기를 되풀이시킬 수 없다.
    await expect(markUploadCompleted(key)).resolves.toBe(false)
    await cleanUpAbandonedUploads(after(60 * 1000))
    expect((await recordOf(key))?.rejectedAt).toBeNull()

    r2.deleteImage.mockClear()
    await cleanUpAbandonedUploads(after(16 * 60 * 1000))
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(key)
    expect((await recordOf(key))?.rejectedAt).not.toBeNull()
  })

  it('leaves no expired upload behind in the daily clean-up', async () => {
    for (let index = 0; index < 45; index += 1) {
      await beginUpload(
        { userId },
        {
          kind: 'presigned',
          objectKey: `projects/${crypto.randomUUID()}.png`,
          sizeBytes: 10,
          ttlMs: HOUR,
        }
      )
    }

    await cleanUpAllAbandonedUploads(after(2 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledTimes(45)
  })

  it('leaves expired uploads of the production bucket for after the cutover', async () => {
    const key = `projects/${crypto.randomUUID()}.png`
    await beginUpload(
      { userId },
      { kind: 'presigned', objectKey: key, sizeBytes: 10, ttlMs: HOUR }
    )
    r2Bucket.name = 'gdgoc-yonsei'
    try {
      expect(await cleanUpAbandonedUploads(after(2 * HOUR))).toBe(0)
    } finally {
      r2Bucket.name = 'test-bucket'
    }
    expect(r2.deleteImage).not.toHaveBeenCalled()

    await cleanUpAbandonedUploads(after(2 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(key)
  })

  it('keeps a completed upload that was saved', async () => {
    const key = await completedUpload()
    await addProject({ mainImage: url(key) })

    await cleanUpAbandonedUploads(after(49 * HOUR))
    expect(r2.deleteImage).not.toHaveBeenCalled()
    expect((await recordOf(key))?.rejectedAt).not.toBeNull()
  })

  it('checks references before deleting an upload that was never completed', async () => {
    // 완료하지 않아도 객체 키로 공개 주소를 만들 수 있어 저장돼 있을 수 있다.
    const used = `projects/${crypto.randomUUID()}.png`
    const unused = `projects/${crypto.randomUUID()}.png`
    for (const objectKey of [used, unused]) {
      await beginUpload(
        { userId },
        { kind: 'presigned', objectKey, sizeBytes: 10, ttlMs: HOUR }
      )
    }
    await addProject({ mainImage: url(used) })

    await cleanUpAbandonedUploads(after(2 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledExactlyOnceWith(unused)
  })

  it('records the size of an import once it has been received', async () => {
    const started = await beginUpload(
      { userId },
      { kind: 'import', objectKey: null, sizeBytes: null, ttlMs: HOUR }
    )
    if (!started.ok) throw new Error('not started')
    const key = `projects/${crypto.randomUUID()}.png`
    await db
      .update(mcpImageUpload)
      .set({ objectKey: key })
      .where(eq(mcpImageUpload.id, started.data))

    expect(await markUploadCompleted(key, 12345)).toBe(true)
    expect(await recordOf(key)).toMatchObject({ sizeBytes: 12345 })
  })
})

describe('upload quota', () => {
  it('limits the bytes a user can reserve in 24 hours, rejected uploads included', async () => {
    expect(await reserve([400, 300])).toMatchObject({ ids: [{}, {}] })
    await db
      .update(mcpImageUpload)
      .set({ rejectedAt: new Date() })
      .where(eq(mcpImageUpload.userId, userId))

    expect(await reserve([301])).toEqual({ exceeded: 'bytes' })
    expect(await reserve([300])).toMatchObject({ ids: [{}] })
    expect(await reserve([1])).toEqual({ exceeded: 'bytes' })
  })

  it('reserves all of a batch or none of it', async () => {
    expect(await reserve([600, 600])).toEqual({ exceeded: 'bytes' })
    expect(await reserve([1, 1, 1], { limit: 2 })).toEqual({
      exceeded: 'count',
    })
    expect(await db.$count(mcpImageUpload)).toBe(0)
  })

  it('stops counting bytes that were reserved more than 24 hours ago', async () => {
    await reserve([1000])
    expect(await reserve([1])).toEqual({ exceeded: 'bytes' })

    await db
      .update(mcpImageUpload)
      .set({ createdAt: after(-25 * HOUR) })
      .where(eq(mcpImageUpload.userId, userId))
    expect(await reserve([1000])).toMatchObject({ ids: [{}] })
  })

  it('does not let simultaneous requests share the same remaining quota', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => reserve([400]))
    )

    expect(results.filter((result) => 'ids' in result)).toHaveLength(2)
    expect(results.filter((result) => 'exceeded' in result)).toHaveLength(3)
  })

  it.each([
    ['bytes', { byteLimit: 1000 }, [400], 700],
    ['count', { limit: 2 }, [1, 1], 1],
  ] as const)(
    'refuses by %s when another request takes the quota just before this one is stored',
    async (exceeded, limits, sizes, competing) => {
      interleave(/insert into "mcp_image_upload"/, () =>
        reserve([competing], limits)
      )

      expect(await reserve([...sizes], limits)).toEqual({ exceeded })
      expect(takePendingInterleave()).toBe(false)
      expect(await db.$count(mcpImageUpload)).toBe(1)
    }
  )

  it('reserves more uploads than one statement can bind, or none of them', async () => {
    const sizes = Array.from({ length: 30 }, () => 1)
    expect(await reserve(sizes, { limit: 29 })).toEqual({ exceeded: 'count' })
    expect(await db.$count(mcpImageUpload)).toBe(0)
    expect(await reserve(sizes, { limit: 30 })).toMatchObject({
      ids: { length: 30 },
    })
    expect(await db.$count(mcpImageUpload)).toBe(30)
  })

  it('counts web and MCP uploads against one quota', async () => {
    await reserve([UPLOAD_BYTES_PER_DAY - 100], {
      byteLimit: UPLOAD_BYTES_PER_DAY,
    })

    await expect(
      beginUpload(
        { userId },
        { kind: 'presigned', objectKey: null, sizeBytes: 101, ttlMs: HOUR }
      )
    ).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
    await expect(
      presignWebImageUploads(actor(), 'projects', [
        { fileName: 'a.png', type: 'image/png', size: 60 },
        { fileName: 'b.png', type: 'image/png', size: 41 },
      ])
    ).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
    expect(r2.presignSizedImageUpload).not.toHaveBeenCalled()

    await expect(
      presignWebImageUploads(actor(), 'projects', [
        { fileName: 'a.png', type: 'image/png', size: 100 },
      ])
    ).resolves.toMatchObject({ ok: true })
    // 크기를 모르는 가져오기는 한도가 남아 있을 때만 시작한다.
    await expect(
      beginUpload(
        { userId },
        { kind: 'import', objectKey: null, sizeBytes: null, ttlMs: HOUR }
      )
    ).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
  })

  it('allows 10GB a day, which 50 full-size images fit in', () => {
    expect(UPLOAD_BYTES_PER_DAY).toBe(10 * 1024 ** 3)
    expect(UPLOAD_BYTES_PER_DAY).toBeGreaterThan(50 * MAX_IMAGE_UPLOAD_BYTES)
  })
})

describe('saving while the cleanup runs', () => {
  it('pushes the expiry of an upload back when it is checked for saving', async () => {
    const key = await issueWebUpload()
    await db
      .update(mcpImageUpload)
      .set({ expiresAt: after(60 * 1000) })
      .where(eq(mcpImageUpload.objectKey, key))

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: true })

    // 확인과 DB 저장 사이에 만료 시각이 지나도 객체는 남아 있어야 한다.
    await cleanUpAbandonedUploads(after(HOUR / 2))
    expect(r2.deleteImage).not.toHaveBeenCalled()
    const expiresAt = (await recordOf(key))!.expiresAt.getTime()
    expect(expiresAt).toBeGreaterThan(Date.now() + 23 * HOUR)

    // 어디에도 저장하지 않았으므로 원본과 복사본(image-copy-on-save.test.ts)이 함께 지워진다.
    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect(r2.deleteImage).toHaveBeenCalledTimes(2)
    expect(r2.deleteImage).toHaveBeenCalledWith(key)
  })

  it('refuses an image whose record the cleanup has already claimed', async () => {
    const key = await issueWebUpload()
    const claimed = await claimExpiredUploads(
      after(25 * HOUR),
      20,
      10 * 60 * 1000,
      after(-23 * HOUR)
    )
    expect(claimed).toMatchObject([{ id: expect.any(String), objectKey: key }])

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    // 잡힌 기록의 만료를 미루면 정리가 끝난 뒤 다시 살아난다.
    expect((await recordOf(key))!.expiresAt.getTime()).toBeLessThan(
      Date.now() + 25 * HOUR
    )
    expect(r2.headImage).not.toHaveBeenCalled()
  })

  it('gives each expired record to only one of two cleanups that run at once', async () => {
    const keys = [await issueWebUpload(), await issueWebUpload()]
    const claim = () =>
      claimExpiredUploads(after(25 * HOUR), 1, 10 * 60 * 1000, after(-HOUR))

    const claimed = (await Promise.all([claim(), claim(), claim()])).flat()

    expect(claimed.map(({ objectKey }) => objectKey).sort()).toEqual(
      keys.sort()
    )
  })

  it('refuses an image that the cleanup claims just before the save holds it', async () => {
    const key = await issueWebUpload()
    interleave(/update "mcp_image_upload" set "expiresAt"/, () =>
      claimExpiredUploads(
        after(25 * HOUR),
        20,
        10 * 60 * 1000,
        after(-23 * HOUR)
      )
    )

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(takePendingInterleave()).toBe(false)
  })

  it('still accepts an image that was kept because another row uses it', async () => {
    const key = await issueWebUpload()
    await addProject({ mainImage: url(key) })
    await cleanUpAbandonedUploads(after(25 * HOUR))

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: true })
  })

  it('does not save when the upload records cannot be read', async () => {
    const key = await issueWebUpload()
    const recover = failQueries(/mcp_image_upload/)

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
    recover()
  })
})

describe('records written before object keys and sizes were recorded', () => {
  async function legacyReservations(count: number, expiresAt: Date) {
    await runBatch(
      insertAll(
        mcpImageUpload,
        Array.from({ length: count }, () => ({
          userId,
          kind: 'presigned' as const,
          objectKey: null,
          expiresAt,
        }))
      )
    )
  }

  it('counts them toward the hourly limit and as no bytes', async () => {
    await legacyReservations(WEB_UPLOADS_PER_HOUR - 1, after(HOUR))

    await expect(
      presignWebImageUploads(actor(), 'projects', [
        { fileName: 'a.png', type: 'image/png', size: MAX_IMAGE_UPLOAD_BYTES },
      ])
    ).resolves.toMatchObject({ ok: true })
    await expect(
      presignWebImageUploads(actor(), 'projects', [
        { fileName: 'a.png', type: 'image/png', size: 1 },
      ])
    ).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' })
  })

  it('closes them without touching R2 and accepts an image that has no record', async () => {
    await legacyReservations(3, after(-HOUR))

    await cleanUpAbandonedUploads(new Date())

    expect(r2.deleteImage).not.toHaveBeenCalled()
    const open = await db
      .select({ id: mcpImageUpload.id })
      .from(mcpImageUpload)
      .where(sql`${mcpImageUpload.rejectedAt} is null`)
    expect(open).toHaveLength(0)

    // 예전 코드가 발급한 URL로 올린 객체에는 기록이 없다. 지금처럼 객체만 보고 받는다.
    await expect(
      verifyUploadedImages([url('projects/legacy.png')], [], 'projects')
    ).resolves.toMatchObject({ ok: true })
  })

  it('removes settled records after two days but keeps open ones', async () => {
    const swept = await issueWebUpload()
    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect((await recordOf(swept))?.rejectedAt).not.toBeNull()

    await db
      .update(mcpImageUpload)
      .set({ createdAt: after(-49 * HOUR) })
      .where(eq(mcpImageUpload.objectKey, swept))
    const held = await issueWebUpload()
    await db
      .update(mcpImageUpload)
      .set({ createdAt: after(-49 * HOUR), expiresAt: after(HOUR) })
      .where(eq(mcpImageUpload.objectKey, held))

    await cleanUpAbandonedUploads(new Date())

    expect(await recordOf(swept)).toBeUndefined()
    // 저장 확인이 만료를 미뤄 둔 기록은 객체를 확인하기 전에 지우지 않는다.
    expect(await recordOf(held)).toBeDefined()
  })
})
