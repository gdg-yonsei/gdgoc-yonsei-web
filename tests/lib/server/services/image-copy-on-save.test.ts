import { eq, isNull } from 'drizzle-orm'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

// 발급한 PUT URL은 15분 동안 살아 있어, 저장할 때 객체를 확인해도 그 뒤에 같은 키에 다른 파일을 올릴 수 있다.
// 저장은 확인한 내용을 발급된 적 없는 키로 복사해 그 주소를 쓴다. 기록·정리는 실제 SQL(PGlite)로,
// R2는 조건부 요청을 흉내 내는 메모리 버킷으로 실행한다.
const testDb = vi.hoisted(() => ({
  current: null as null | Awaited<
    ReturnType<typeof import('@/tests/helpers/auth-test-db').getAuthTestDb>
  >,
}))
vi.mock('@/db', () => ({
  get db() {
    return testDb.current!.db
  },
}))
vi.mock(
  '@/lib/server/storage/r2',
  async () => (await import('@/tests/helpers/fake-r2')).fakeR2
)
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))
vi.mock('@/lib/server/after-response', () => ({ runAfterResponse: vi.fn() }))

import { mcpImageUpload } from '@/db/schema/mcp-image-upload'
import { users } from '@/db/schema/users'
import { cleanUpAbandonedUploads } from '@/lib/server/services/admin/images/lifecycle'
import { storedImage } from '@/lib/server/services/admin/images/shared'
import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import { presignWebImageUploads } from '@/lib/server/services/admin/images/web-upload'
import { reserveUploads } from '@/lib/server/uploads/upload-records'
import { getAuthTestDb } from '@/tests/helpers/auth-test-db'
import { bucket, fakeR2, putObject } from '@/tests/helpers/fake-r2'

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
])
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9])
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 7, 7, 7])
const HOUR = 60 * 60 * 1000
const url = (key: string) => `https://cdn.example/${key}`
const keyOf = (imageUrl: string) =>
  imageUrl.slice('https://cdn.example/'.length)
const after = (ms: number) => new Date(Date.now() + ms)

let userId = ''

beforeAll(async () => {
  testDb.current = await getAuthTestDb()
}, 60_000)

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  bucket.clear()
  const { db, client } = testDb.current!
  await client.exec(
    'TRUNCATE "mcp_image_upload", "announcements", "projects", "sessions", "parts", "generations" CASCADE'
  )
  const [user] = await db
    .insert(users)
    .values({
      name: 'Uploader',
      email: `${crypto.randomUUID()}@example.com`,
      role: 'MEMBER',
    })
    .returning({ id: users.id })
  userId = user!.id
})

afterEach(() => {
  vi.restoreAllMocks()
})

const run = (statement: string, params: unknown[] = []) =>
  testDb.current!.client.query(statement, params)

/** 웹 업로드 URL을 발급받고 그 키에 내용을 올린다. */
async function upload(
  bytes: Uint8Array,
  prefix = 'projects',
  fileName = 'photo.png'
) {
  const type = fileName.endsWith('.jpg') ? 'image/jpeg' : 'image/png'
  const issued = await presignWebImageUploads({ userId }, prefix, [
    { fileName, type, size: bytes.length },
  ])
  if (!issued.ok) throw new Error(`not issued: ${issued.code}`)
  const key = issued.data[0]!.fileName
  putObject(key, bytes, { contentType: type })
  return key
}

async function save(
  images: string[],
  target: 'projects' | 'users' = 'projects'
) {
  const stored = await verifyUploadedImages(images, [], target)
  if (!stored.ok) throw new Error(`not stored: ${stored.code}`)
  return images.map((image) => storedImage(stored.data, image))
}

async function addProject(columns: Record<string, unknown>) {
  const [generation] = (
    await run(
      `INSERT INTO "generations" ("startDate", "name") VALUES ('2026-01-01', $1) RETURNING "id"`,
      [crypto.randomUUID()]
    )
  ).rows as { id: number }[]
  const names = ['name', 'authorId', 'generationId', ...Object.keys(columns)]
  await run(
    `INSERT INTO "projects" (${names.map((name) => `"${name}"`).join(', ')})
     VALUES (${names.map((_, index) => `$${index + 1}`).join(', ')})`,
    ['Project', userId, generation!.id, ...Object.values(columns)]
  )
}

const records = () =>
  testDb
    .current!.db.select()
    .from(mcpImageUpload)
    .orderBy(mcpImageUpload.createdAt)

describe('saving an uploaded image', () => {
  it('stores a key that was never issued, so the upload URL cannot change the saved image', async () => {
    const key = await upload(PNG)
    const [saved] = await save([url(key)])

    const savedKey = keyOf(saved!)
    expect(savedKey).toMatch(/^projects\/[0-9a-f-]{36}\.png$/)
    expect(savedKey).not.toBe(key)
    // 발급 기록(web)에는 복사본의 키가 없다. 그 키로 가는 업로드 URL은 만들어진 적이 없다.
    const issuedKeys = (await records())
      .filter((record) => record.kind === 'web')
      .map((record) => record.objectKey)
    expect(issuedKeys).toEqual([key])

    // 저장한 뒤, 아직 살아 있는 PUT URL로 같은 키에 실행 파일을 올린다.
    putObject(key, EXE, {
      contentType: 'image/png',
      contentDisposition: 'attachment; filename="GDGoC-Setup.exe"',
    })

    expect(bucket.get(savedKey)).toMatchObject({
      bytes: PNG,
      contentType: 'image/png',
    })
    expect(bucket.get(savedKey)!.contentDisposition).toBeUndefined()
  })

  it('names the copy after the real image type and keeps the folder of the key', async () => {
    // 이름만 .png인 JPEG다. 복사본은 확인한 형식의 확장자와 Content-Type을 쓴다.
    const key = await upload(JPEG, `users/${userId}`)
    const [saved] = await save([url(key)], 'users')

    expect(keyOf(saved!)).toMatch(
      new RegExp(`^users/${userId}/[0-9a-f-]{36}\\.jpg$`)
    )
    expect(bucket.get(keyOf(saved!))!.contentType).toBe('image/jpeg')
  })

  it('does not carry over headers that the uploader added outside the signature', async () => {
    const key = await upload(PNG)
    // 저장 확인은 내려받기 헤더가 붙은 객체를 거절한다. inline은 받지만 복사본에는 남기지 않는다.
    putObject(key, PNG, {
      contentType: 'image/png',
      contentDisposition: 'inline; filename="x.png"',
    })
    const [saved] = await save([url(key)])

    expect(bucket.get(keyOf(saved!))!.contentDisposition).toBeUndefined()
  })

  it('copies an image once when the main image and a content image are the same URL', async () => {
    const key = await upload(PNG)
    const other = await upload(PNG)
    const saved = await save([url(key), url(other), url(key)])

    expect(saved[0]).toBe(saved[2])
    expect(saved[1]).not.toBe(saved[0])
    expect(fakeR2.copyImage).toHaveBeenCalledTimes(2)
  })

  it('leaves values that are already on the row and static images as they are', async () => {
    const kept = url('projects/kept.png')
    const stored = await verifyUploadedImages(
      [kept, '/project-default.png', null],
      [kept],
      'projects'
    )

    expect(stored).toEqual({ ok: true, data: new Map() })
    expect(storedImage(new Map(), kept)).toBe(kept)
    expect(storedImage(new Map(), null)).toBeNull()
    expect(fakeR2.copyImage).not.toHaveBeenCalled()
  })

  it('refuses the save when the object changes between the check and the copy', async () => {
    const key = await upload(PNG)
    // 매직 바이트를 읽은 직후, 복사하기 전에 다른 파일을 올린다.
    const readHead = fakeR2.readImageHead.getMockImplementation()!
    fakeR2.readImageHead.mockImplementationOnce(async (...args) => {
      const head = await readHead(...args)
      putObject(key, EXE, { contentType: 'image/png' })
      return head
    })

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    // 바뀐 내용은 어디에도 복사되지 않았다.
    expect([...bucket.keys()]).toEqual([key])
  })

  it('refuses the save when the object changes between the header check and the read', async () => {
    const key = await upload(PNG)
    const head = fakeR2.headImage.getMockImplementation()!
    fakeR2.headImage.mockImplementationOnce(async (...args) => {
      const result = await head(...args)
      putObject(key, EXE, { contentType: 'image/png' })
      return result
    })

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(fakeR2.copyImage).not.toHaveBeenCalled()
  })

  it('copies nothing when one of several images is not an image', async () => {
    const good = await upload(PNG)
    const bad = await upload(EXE)

    await expect(
      verifyUploadedImages([url(good), url(bad)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(fakeR2.copyImage).not.toHaveBeenCalled()
    expect((await records()).map((record) => record.kind)).toEqual([
      'web',
      'web',
    ])
  })

  it('fails closed without blaming the image when the copy cannot be made', async () => {
    const key = await upload(PNG)
    fakeR2.copyImage.mockRejectedValueOnce(new Error('R2 timeout'))

    await expect(
      verifyUploadedImages([url(key)], [], 'projects')
    ).resolves.toMatchObject({ ok: false, code: 'INTERNAL' })
  })

  it('copies at most four images at a time', async () => {
    const keys = []
    for (let index = 0; index < 9; index += 1) keys.push(await upload(PNG))
    let running = 0
    let most = 0
    const copy = fakeR2.copyImage.getMockImplementation()!
    fakeR2.copyImage.mockImplementation(async (...args) => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return copy(...args)
    })

    await save(keys.map(url))
    fakeR2.copyImage.mockImplementation(copy)

    expect(fakeR2.copyImage).toHaveBeenCalledTimes(9)
    expect(most).toBe(4)
  })
})

describe('copies and the expiry cleanup', () => {
  it('deletes the copy after an hour when the database save failed', async () => {
    const key = await upload(PNG)
    const [saved] = await save([url(key)])
    // 서비스가 복사본을 받은 뒤 DB 저장에 실패했다. 어떤 행도 복사본을 가리키지 않는다.

    await cleanUpAbandonedUploads(after(0.9 * HOUR))
    expect(bucket.has(keyOf(saved!))).toBe(true)

    await cleanUpAbandonedUploads(after(1.1 * HOUR))
    expect(bucket.has(keyOf(saved!))).toBe(false)
    expect(bucket.has(key)).toBe(true)

    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect(bucket.has(key)).toBe(false)
  })

  it('keeps the saved copy and deletes the original upload', async () => {
    const key = await upload(PNG)
    const [saved] = await save([url(key)])
    await addProject({ mainImage: saved })

    await cleanUpAbandonedUploads(after(25 * HOUR))

    expect(bucket.has(keyOf(saved!))).toBe(true)
    expect(bucket.has(key)).toBe(false)
    const open = await testDb
      .current!.db.select()
      .from(mcpImageUpload)
      .where(isNull(mcpImageUpload.rejectedAt))
    expect(open).toHaveLength(0)
  })

  it('keeps the original for a day so that an open form can be saved again', async () => {
    const key = await upload(PNG)
    const [first] = await save([url(key)])
    await cleanUpAbandonedUploads(after(23 * HOUR))

    const [second] = await save([url(key)])
    expect(second).not.toBe(first)
    expect(bucket.get(keyOf(second!))!.bytes).toEqual(PNG)
  })

  it('does not count copies toward the upload quota of the user', async () => {
    const key = await upload(PNG)
    await save([url(key)])

    const [copy] = (await records()).filter((record) => record.kind === 'copy')
    expect(copy).toMatchObject({ userId: null, sizeBytes: null })
    // 발급한 한 장만 세므로 개수 한도 2에 한 장이 더 들어간다.
    await expect(
      reserveUploads({
        userId,
        kind: 'web',
        uploads: [
          { objectKey: `projects/${crypto.randomUUID()}.png`, sizeBytes: 1 },
        ],
        expiresAt: after(HOUR),
        limit: 2,
        windowStart: after(-HOUR),
        byteLimit: PNG.length + 1,
        byteWindowStart: after(-24 * HOUR),
      })
    ).resolves.toMatchObject({ ids: [{}] })
  })
})

describe('uploads that only a Markdown body links to', () => {
  // 본문에 직접 적은 주소는 저장할 때 확인을 거치지 않는다. 만료 정리는 쓰이는 객체를 남기므로,
  // 이미지가 아닌 파일을 올리고 주소를 본문에 적어 두면 이미지 도메인에 계속 남았다.
  it('deletes a linked object that is not an image and keeps a real image', async () => {
    const installer = await upload(EXE)
    const photo = await upload(PNG)
    await addProject({
      content: `[installer](${url(installer)}) ![photo](${url(photo)})`,
    })

    await cleanUpAbandonedUploads(after(25 * HOUR))

    expect(bucket.has(installer)).toBe(false)
    expect(bucket.has(photo)).toBe(true)
    const open = await testDb
      .current!.db.select()
      .from(mcpImageUpload)
      .where(isNull(mcpImageUpload.rejectedAt))
    expect(open).toHaveLength(0)
  })

  it('deletes a linked object that is stored as a named download', async () => {
    const key = await upload(PNG)
    putObject(key, PNG, {
      contentType: 'image/png',
      contentDisposition: 'attachment; filename="GDGoC-Setup.exe"',
    })
    await addProject({ contentKo: url(key) })

    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect(bucket.has(key)).toBe(false)
  })

  it('deletes nothing when the object cannot be read and checks again later', async () => {
    const key = await upload(EXE)
    await addProject({ content: url(key) })
    fakeR2.headImage.mockRejectedValueOnce(new Error('R2 timeout'))

    await cleanUpAbandonedUploads(after(25 * HOUR))
    expect(bucket.has(key)).toBe(true)
    const [record] = await testDb
      .current!.db.select()
      .from(mcpImageUpload)
      .where(eq(mcpImageUpload.objectKey, key))
    expect(record!.rejectedAt).toBeNull()

    // 임대(10분)가 끝난 뒤 다시 본다.
    await cleanUpAbandonedUploads(after(25 * HOUR + 11 * 60 * 1000))
    expect(bucket.has(key)).toBe(false)
  })

  it('does not settle a linked upload while its upload URL can still be used', async () => {
    // 지우지 못한 거절 업로드는 바로 만료된다. 발급 15분 안이라 같은 키에 아직 올릴 수 있다.
    const key = await upload(PNG)
    await addProject({ content: url(key) })
    await testDb
      .current!.db.update(mcpImageUpload)
      .set({ expiresAt: after(-1000) })
      .where(eq(mcpImageUpload.objectKey, key))

    await cleanUpAbandonedUploads(after(60 * 1000))
    const [record] = await testDb
      .current!.db.select()
      .from(mcpImageUpload)
      .where(eq(mcpImageUpload.objectKey, key))
    // "이미지라서 남김"으로 닫으면, 그 뒤에 올린 다른 파일은 다시 확인되지 않는다.
    expect(record!.rejectedAt).toBeNull()

    putObject(key, EXE, { contentType: 'image/png' })
    await cleanUpAbandonedUploads(after(16 * 60 * 1000))
    expect(bucket.has(key)).toBe(false)
  })
})
