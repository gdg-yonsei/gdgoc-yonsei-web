import { eq } from 'drizzle-orm'
import sharp, { type Sharp } from 'sharp'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

// 이미 버킷에 있는 객체를 한 번 훑는 작업. 임대·이어서 하기·참조 확인은 실제 SQL(PGlite)로, R2는 조건부
// 요청을 흉내 내는 메모리 버킷으로, 이미지는 실제 인코더(sharp)가 만든 파일로 실행한다.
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
const env = vi.hoisted(() => ({
  imageUrl: 'https://image.gdgyonsei.moveto.kr/',
  siteUrl: 'https://gdgoc.yonsei.ac.kr',
}))
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: env.imageUrl }),
  getAuthEnv: () => ({ BETTER_AUTH_URL: env.siteUrl }),
}))
// 뺀 결과가 원본과 다른 이미지가 되는 경우를 만들 수 있게 한다. 기본은 실제 구현이다.
const metadata = vi.hoisted(() => ({
  override: null as null | ((bytes: Uint8Array) => Uint8Array),
}))
vi.mock('@/lib/image-metadata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/image-metadata')>()
  return {
    ...actual,
    stripImageMetadata: (source: ReadableStream<Uint8Array>) => {
      const { override } = metadata
      if (!override) return actual.stripImageMetadata(source)
      return new ReadableStream<Uint8Array>({
        async start(controller) {
          const bytes = new Uint8Array(await new Response(source).arrayBuffer())
          controller.enqueue(override(bytes))
          controller.close()
        },
      })
    },
  }
})

import { maintenanceTasks } from '@/db/schema/maintenance-tasks'
import { mcpImageUpload } from '@/db/schema/mcp-image-upload'
import { users } from '@/db/schema/users'
import {
  DELETE_ORPHANS_TASK,
  MAX_REWRITE_BYTES,
  STRIP_METADATA_TASK,
  runStoredImageMaintenance,
} from '@/lib/server/services/admin/images/maintenance'
import { getAuthTestDb } from '@/tests/helpers/auth-test-db'
import { bucket, fakeR2, putObject } from '@/tests/helpers/fake-r2'

const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000
const url = (key: string) => `https://image.gdgyonsei.moveto.kr/${key}`
const ago = (ms: number) => new Date(Date.now() - ms)

const picture = (width = 8, height = 4) =>
  sharp({
    create: { width, height, channels: 3, background: { r: 9, g: 99, b: 199 } },
  })
const withLocation = (image: Sharp) =>
  image.withExif({
    IFD0: { Make: 'SecretPhone' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 33/1 59/1' },
  })

let dirtyJpeg: Buffer
let cleanPng: Buffer
let gif: Buffer
let otherSize: Buffer
let userId = ''

const run = (statement: string, params: unknown[] = []) =>
  testDb.current!.client.query(statement, params)

async function taskOf(name: string) {
  const [task] = await testDb
    .current!.db.select()
    .from(maintenanceTasks)
    .where(eq(maintenanceTasks.name, name))
  return task
}

/** 메타데이터가 든 JPEG. 내용이 서로 달라야 할 때 크기를 바꾼다. */
const dirty = (size = 8) =>
  withLocation(picture(size, 4))
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer()

const old = { lastModified: ago(30 * DAY) }

beforeAll(async () => {
  testDb.current = await getAuthTestDb()
  dirtyJpeg = await dirty()
  cleanPng = await picture().png().toBuffer()
  gif = await picture().gif().toBuffer()
  otherSize = await picture(2, 2).jpeg().toBuffer()
}, 60_000)

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.stubEnv('NODE_ENV', 'production')
  env.imageUrl = 'https://image.gdgyonsei.moveto.kr/'
  env.siteUrl = 'https://gdgoc.yonsei.ac.kr'
  metadata.override = null
  bucket.clear()
  const { db, client } = testDb.current!
  await client.exec(
    'TRUNCATE "maintenance_tasks", "mcp_image_upload", "announcements", "projects", "sessions", "parts", "generations" CASCADE'
  )
  await client.exec('DELETE FROM "user"')
  const [user] = await db
    .insert(users)
    .values({
      name: 'Member',
      email: `${crypto.randomUUID()}@example.com`,
      role: 'MEMBER',
    })
    .returning({ id: users.id })
  userId = user!.id
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const exifOf = async (key: string) =>
  (await sharp(bucket.get(key)!.bytes).metadata()).exif?.toString('latin1') ??
  ''

describe('where the maintenance runs', () => {
  it.each([
    ['local development', () => vi.stubEnv('NODE_ENV', 'development')],
    ['unit tests', () => vi.stubEnv('NODE_ENV', 'test')],
    [
      'the development deployment',
      () => (env.imageUrl = 'https://dev.image.gdgyonsei.moveto.kr/'),
    ],
    // e2e 운영 빌드는 next build + next start지만 사이트 주소가 localhost다.
    ['an e2e production build', () => (env.siteUrl = 'http://localhost:3100')],
    ['a deployment with a broken site URL', () => (env.siteUrl = '')],
  ])('does nothing in %s', async (_name, arrange) => {
    arrange()
    putObject('users/a.jpg', dirtyJpeg, old)

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.listImages).not.toHaveBeenCalled()
    expect(bucket.get('users/a.jpg')!.bytes).toEqual(dirtyJpeg)
    expect(await taskOf(STRIP_METADATA_TASK)).toBeUndefined()
    expect(await taskOf(DELETE_ORPHANS_TASK)).toBeUndefined()
  })
})

describe(STRIP_METADATA_TASK, () => {
  // 이 작업은 쓰이지 않는 사진 삭제가 끝난 뒤에만 시작한다. 나열 호출을 세는 테스트가 이 작업의 호출만 보게 한다.
  beforeEach(async () => {
    await testDb
      .current!.db.insert(maintenanceTasks)
      .values({ name: DELETE_ORPHANS_TASK, finishedAt: new Date() })
  })

  it('rewrites only the objects whose content the stripping changes', async () => {
    putObject('projects/dirty.jpg', dirtyJpeg, {
      ...old,
      contentType: 'image/jpeg',
    })
    putObject('sessions/clean.png', cleanPng, {
      ...old,
      contentType: 'image/png',
    })
    putObject('users/m1/anim.gif', gif, { ...old, contentType: 'image/gif' })
    putObject('users/m1/notes.png', new TextEncoder().encode('not an image'), {
      ...old,
      contentType: 'image/png',
    })
    const before = new Map(bucket)

    await runStoredImageMaintenance(new Date())

    expect(await exifOf('projects/dirty.jpg')).not.toContain('SecretPhone')
    const rewritten = bucket.get('projects/dirty.jpg')!
    // Content-Type은 그대로이고, 사진이 돌아가 보이지 않게 방향은 남는다.
    expect(rewritten.contentType).toBe('image/jpeg')
    expect(await sharp(rewritten.bytes).metadata()).toMatchObject({
      format: 'jpeg',
      width: 8,
      height: 4,
      orientation: 6,
    })
    // 바뀔 것이 없는 객체는 쓰지 않는다.
    expect(fakeR2.replaceImage).toHaveBeenCalledTimes(1)
    for (const key of [
      'sessions/clean.png',
      'users/m1/anim.gif',
      'users/m1/notes.png',
    ]) {
      expect(bucket.get(key)).toBe(before.get(key))
    }
    const task = await taskOf(STRIP_METADATA_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toEqual({
      scanned: 4,
      rewritten: 1,
      unchanged: 1,
      notImage: 2,
      passes: 1,
      failedPasses: 0,
      firstStartedAt: expect.any(Number),
      passStartedAt: expect.any(Number),
    })
  })

  // 돌리지 않고 찍은 사진은 방향이 1이고, 1은 메타데이터와 함께 빠진다. 달라졌다고 보고 건너뛰면 위치가 남는다.
  it.each(['jpeg', 'png', 'webp'] as const)(
    'cleans a %s whose orientation is the default',
    async (format) => {
      const key = `projects/upright.${format}`
      const upright = await withLocation(picture())
        .withMetadata({ orientation: 1 })
        .toFormat(format)
        .toBuffer()
      putObject(key, upright, old)
      expect((await sharp(upright).metadata()).orientation).toBe(1)
      expect(await exifOf(key)).toContain('SecretPhone')

      await runStoredImageMaintenance(new Date())

      expect(await exifOf(key)).not.toContain('SecretPhone')
      expect((await taskOf(STRIP_METADATA_TASK))!.result).toMatchObject({
        rewritten: 1,
      })
    }
  )

  it('writes nothing when it runs again over objects it already cleaned', async () => {
    putObject('projects/dirty.jpg', dirtyJpeg, old)
    await runStoredImageMaintenance(new Date())
    const cleaned = bucket.get('projects/dirty.jpg')!
    // 다시 쓴 객체는 방금 바뀐 것이라 최근 객체로 건너뛴다. 오래된 객체로 돌려 실제로 다시 보게 한다.
    cleaned.lastModified = ago(30 * DAY)
    await testDb.current!.db.delete(maintenanceTasks)
    fakeR2.replaceImage.mockClear()

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.replaceImage).not.toHaveBeenCalled()
    expect(bucket.get('projects/dirty.jpg')).toBe(cleaned)
    expect((await taskOf(STRIP_METADATA_TASK))!.result).toMatchObject({
      unchanged: 1,
    })
  })

  it('does not run again once it has finished', async () => {
    await runStoredImageMaintenance(new Date())
    putObject('projects/later.jpg', dirtyJpeg, old)
    fakeR2.listImages.mockClear()

    await runStoredImageMaintenance(new Date(Date.now() + DAY))

    expect(fakeR2.listImages).not.toHaveBeenCalled()
    expect(bucket.get('projects/later.jpg')!.bytes).toEqual(dirtyJpeg)
  })

  it('leaves an object alone when the result is not the same image', async () => {
    putObject('projects/dirty.jpg', dirtyJpeg, old)
    // 뺀 결과의 가로·세로가 원본과 다르다.
    metadata.override = () => new Uint8Array(otherSize)

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.replaceImage).not.toHaveBeenCalled()
    expect(bucket.get('projects/dirty.jpg')!.bytes).toEqual(dirtyJpeg)
    expect((await taskOf(STRIP_METADATA_TASK))!.result).toMatchObject({
      unverified: 1,
    })
  })

  it('leaves an object alone when the result cannot be read as an image', async () => {
    putObject('projects/dirty.jpg', dirtyJpeg, old)
    metadata.override = (bytes) => bytes.slice(0, 20)

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.replaceImage).not.toHaveBeenCalled()
    expect((await taskOf(STRIP_METADATA_TASK))!.result).toMatchObject({
      unverified: 1,
    })
  })

  it('skips objects from the last day, whose upload URL may still be in use', async () => {
    putObject('projects/new.jpg', dirtyJpeg, {
      lastModified: ago(23 * 60 * MINUTE),
    })

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.readImage).not.toHaveBeenCalled()
    expect(bucket.get('projects/new.jpg')!.bytes).toEqual(dirtyJpeg)
  })

  // 처음 돌기 직전에 예전 코드로 올라온 사진이다. 건너뛴 채 닫으면 다시 보지 않는다.
  it('comes back later for the objects it skipped as recent, then closes', async () => {
    putObject('projects/new.jpg', dirtyJpeg, {
      lastModified: ago(60 * MINUTE),
    })
    const startedAt = new Date()

    await runStoredImageMaintenance(startedAt)
    // 배포가 이어져 같은 날 서버가 여러 번 새로 떠도 닫히지 않는다.
    for (const hours of [1, 2, 3, 4]) {
      await runStoredImageMaintenance(
        new Date(startedAt.getTime() + hours * 60 * MINUTE)
      )
    }
    expect((await taskOf(STRIP_METADATA_TASK))!.finishedAt).toBeNull()
    expect(await exifOf('projects/new.jpg')).toContain('SecretPhone')

    // 배포가 겹치는 동안 예전 코드가 발급한 URL로 올라온 사진이다.
    putObject('projects/overlap.jpg', dirtyJpeg, {
      lastModified: new Date(startedAt.getTime() + 10 * MINUTE),
    })
    // 다음 날 R2가 한 번 실패한다. 최근 객체 때문에 여러 번 훑었어도 다시 시도한다.
    fakeR2.replaceImage.mockRejectedValueOnce(new Error('R2 timeout'))
    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))
    expect(await exifOf('projects/new.jpg')).toContain('SecretPhone')

    // 그다음 날에도 새로 올라온 사진이 있지만, 첫 하루까지 올라온 것을 모두 봤으므로 닫는다.
    const later = new Date(startedAt.getTime() + 2 * DAY)
    putObject('projects/newer.jpg', cleanPng, { lastModified: later })
    await runStoredImageMaintenance(later)

    expect(await exifOf('projects/new.jpg')).not.toContain('SecretPhone')
    expect(await exifOf('projects/overlap.jpg')).not.toContain('SecretPhone')
    const task = await taskOf(STRIP_METADATA_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toMatchObject({ rewritten: 2, recent: 1 })
  })

  it('does not load an object over the size cap into memory', async () => {
    const huge = new Uint8Array(MAX_REWRITE_BYTES + 1)
    huge.set(dirtyJpeg)
    putObject('projects/huge.jpg', huge, old)

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.readImage).not.toHaveBeenCalled()
    expect(fakeR2.replaceImage).not.toHaveBeenCalled()
    expect((await taskOf(STRIP_METADATA_TASK))!.result).toMatchObject({
      tooLarge: 1,
    })
  })

  it('does not bring back an object that was deleted while it was being processed', async () => {
    putObject('users/m1/gone.jpg', dirtyJpeg, old)
    const read = fakeR2.readImage.getMockImplementation()!
    fakeR2.readImage.mockImplementationOnce(async (...args) => {
      const object = await read(...args)
      // 읽은 뒤, 다시 쓰기 전에 프로필 사진이 지워졌다.
      bucket.delete('users/m1/gone.jpg')
      return object
    })

    await runStoredImageMaintenance(new Date())

    expect(bucket.has('users/m1/gone.jpg')).toBe(false)
    expect(await taskOf(STRIP_METADATA_TASK)).toMatchObject({
      finishedAt: null,
      result: { passes: 1 },
    })
    // 다음에 다시 훑어 남은 것이 없으면 닫는다.
    await runStoredImageMaintenance(new Date(Date.now() + DAY))
    expect((await taskOf(STRIP_METADATA_TASK))!.finishedAt).not.toBeNull()
  })

  it('does not overwrite an object that was replaced while it was being processed', async () => {
    putObject('projects/a.jpg', dirtyJpeg, old)
    const read = fakeR2.readImage.getMockImplementation()!
    fakeR2.readImage.mockImplementationOnce(async (...args) => {
      const object = await read(...args)
      putObject('projects/a.jpg', cleanPng)
      return object
    })

    await runStoredImageMaintenance(new Date())

    expect(bucket.get('projects/a.jpg')!.bytes).toEqual(cleanPng)
  })

  it('continues from the saved cursor after the process stopped', async () => {
    // 한 묶음은 20개다. 세 묶음째를 나열하다가 프로세스가 죽는다.
    const keys = Array.from(
      { length: 45 },
      (_, index) => `projects/${String(index).padStart(2, '0')}.jpg`
    )
    for (const key of keys) putObject(key, dirtyJpeg, old)
    const list = fakeR2.listImages.getMockImplementation()!
    fakeR2.listImages
      .mockImplementationOnce(list)
      .mockImplementationOnce(list)
      .mockRejectedValueOnce(new Error('process stopped'))
    const startedAt = new Date()

    await runStoredImageMaintenance(startedAt)

    expect(await taskOf(STRIP_METADATA_TASK)).toMatchObject({
      cursor: keys[39],
      finishedAt: null,
      result: { scanned: 40, rewritten: 40 },
    })
    expect(fakeR2.replaceImage).toHaveBeenCalledTimes(40)

    // 임대(15분)가 끝나기 전에는 다른 실행이 이어받지 않는다.
    await runStoredImageMaintenance(new Date(startedAt.getTime() + 10 * MINUTE))
    expect(fakeR2.replaceImage).toHaveBeenCalledTimes(40)

    fakeR2.readImage.mockClear()
    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))

    // 앞의 40개는 다시 읽지 않는다.
    expect(fakeR2.readImage.mock.calls.map(([key]) => key)).toEqual(
      keys.slice(40)
    )
    const task = await taskOf(STRIP_METADATA_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toMatchObject({ scanned: 45, rewritten: 45 })
  })

  it('lets only one of two overlapping processes do the work', async () => {
    for (let index = 0; index < 5; index += 1) {
      putObject(`projects/${index}.jpg`, dirtyJpeg, old)
    }
    const now = new Date()

    await Promise.all([
      runStoredImageMaintenance(now),
      runStoredImageMaintenance(now),
    ])

    expect(fakeR2.readImage).toHaveBeenCalledTimes(5)
    expect(fakeR2.replaceImage).toHaveBeenCalledTimes(5)
  })

  it('stops when another process took over an expired lease', async () => {
    for (let index = 0; index < 25; index += 1) {
      putObject(
        `projects/${String(index).padStart(2, '0')}.jpg`,
        dirtyJpeg,
        old
      )
    }
    const list = fakeR2.listImages.getMockImplementation()!
    fakeR2.listImages.mockImplementationOnce(async (...args) => {
      const page = await list(...args)
      // 첫 묶음을 처리하는 동안 임대가 끝나 다른 프로세스가 잡았다.
      await testDb
        .current!.db.update(maintenanceTasks)
        .set({ leaseUntil: new Date(Date.now() + 60 * MINUTE) })
        .where(eq(maintenanceTasks.name, STRIP_METADATA_TASK))
      return page
    })

    await runStoredImageMaintenance(new Date())

    // 첫 묶음(20개)만 하고 멈춘다. 다른 프로세스의 진행 상태를 덮어쓰지 않는다.
    expect(fakeR2.replaceImage).toHaveBeenCalledTimes(20)
    expect(await taskOf(STRIP_METADATA_TASK)).toMatchObject({
      cursor: null,
      finishedAt: null,
    })
  })

  it('goes on after an object fails, and runs again later instead of closing', async () => {
    putObject('projects/a.jpg', dirtyJpeg, old)
    putObject('projects/b.jpg', await dirty(10), old)
    putObject('projects/c.jpg', await dirty(12), old)
    fakeR2.replaceImage.mockRejectedValueOnce(new Error('R2 timeout'))
    const startedAt = new Date()

    await runStoredImageMaintenance(startedAt)

    expect(await exifOf('projects/a.jpg')).toContain('SecretPhone')
    expect(await exifOf('projects/b.jpg')).not.toContain('SecretPhone')
    expect(await exifOf('projects/c.jpg')).not.toContain('SecretPhone')
    // 실패한 키는 로그에 남는다.
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('"key":"projects/a.jpg"'),
      expect.anything()
    )
    expect(await taskOf(STRIP_METADATA_TASK)).toMatchObject({
      cursor: null,
      finishedAt: null,
      result: { passes: 1 },
    })

    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))

    expect(await exifOf('projects/a.jpg')).not.toContain('SecretPhone')

    // 다시 쓴 객체는 최근 객체로 보인다. 하루 더 훑어 남은 것이 없으면 닫는다.
    await runStoredImageMaintenance(new Date(startedAt.getTime() + 2 * DAY))
    const task = await taskOf(STRIP_METADATA_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toMatchObject({ passes: 3, failedPasses: 1 })
  })

  it('closes after three passes when an object keeps failing', async () => {
    putObject('projects/a.jpg', dirtyJpeg, old)
    fakeR2.replaceImage.mockRejectedValue(new Error('R2 refuses'))
    const startedAt = Date.now()

    for (let day = 0; day < 4; day += 1) {
      await runStoredImageMaintenance(new Date(startedAt + day * DAY))
    }
    // 세 번 훑은 뒤에는 닫혀서 네 번째 실행은 아무것도 하지 않는다.
    expect(fakeR2.replaceImage).toHaveBeenCalledTimes(3)
    fakeR2.replaceImage.mockReset()
    const task = await taskOf(STRIP_METADATA_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toMatchObject({ failed: 1, passes: 3 })
  })
})

describe(DELETE_ORPHANS_TASK, () => {
  const veryOld = { lastModified: ago(30 * DAY) }

  /** 다른 회원이 쓰고 있는 사진 하나. 이 DB가 이 버킷의 주인이라는 근거가 된다. */
  async function useOnePhoto() {
    putObject(`users/${userId}/mine.png`, cleanPng, veryOld)
    await testDb
      .current!.db.update(users)
      .set({ image: url(`users/${userId}/mine.png`) })
      .where(eq(users.id, userId))
  }

  /** 메타데이터 작업을 끝난 것으로 둔다. 나열 호출을 세는 테스트가 이 작업의 호출만 보게 한다. */
  const stripAlreadyDone = () =>
    testDb
      .current!.db.insert(maintenanceTasks)
      .values({ name: STRIP_METADATA_TASK, finishedAt: new Date() })

  it('deletes old profile photos that nothing uses and keeps everything else', async () => {
    await useOnePhoto()
    putObject('users/gone-member/old.png', cleanPng, veryOld)
    putObject('users/legacy-flat.png', cleanPng, veryOld)
    // 최근 사진: 저장 중이거나 만료 정리가 맡고 있을 수 있다.
    putObject('users/m2/recent.png', cleanPng, {
      lastModified: ago(23 * 60 * MINUTE),
    })
    // 닫히지 않은 업로드 기록이 있는 사진.
    putObject('users/m2/open.png', cleanPng, veryOld)
    await testDb.current!.db.insert(mcpImageUpload).values({
      kind: 'web',
      objectKey: 'users/m2/open.png',
      expiresAt: new Date(Date.now() + DAY),
    })
    // 닫힌 기록은 막지 않는다.
    putObject('users/m2/settled.png', cleanPng, veryOld)
    await testDb.current!.db.insert(mcpImageUpload).values({
      kind: 'web',
      objectKey: 'users/m2/settled.png',
      expiresAt: ago(20 * DAY),
      rejectedAt: ago(19 * DAY),
    })
    // 공지 본문에만 적힌 사진도 쓰이는 것이다.
    putObject('users/m3/in-notice.png', cleanPng, veryOld)
    await run(
      `INSERT INTO "announcements" ("title", "body") VALUES ('N', $1)`,
      [`![photo](${url('users/m3/in-notice.png')})`]
    )
    // 프로젝트와 세션 이미지는 세기만 한다.
    putObject('projects/unused.png', cleanPng, veryOld)
    putObject('sessions/unused.png', cleanPng, veryOld)

    await runStoredImageMaintenance(new Date())

    expect([...bucket.keys()].sort()).toEqual(
      [
        'projects/unused.png',
        'sessions/unused.png',
        'users/m2/open.png',
        'users/m2/recent.png',
        'users/m3/in-notice.png',
        `users/${userId}/mine.png`,
      ].sort()
    )
    const task = await taskOf(DELETE_ORPHANS_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toEqual({
      scanned: 9,
      projectsOrphans: 1,
      sessionsOrphans: 1,
      usersOrphans: 3,
      usersReferenced: 2,
      deleted: 3,
      passes: 1,
      failedPasses: 0,
    })
  })

  // 메타데이터를 먼저 빼면 다시 쓴 사진이 새 객체로 보여, 하필 위치 정보가 있던 예전 사진이 지워지지 않는다.
  it('deletes an unused photo that carries metadata, before anything rewrites it', async () => {
    await useOnePhoto()
    putObject('users/gone-member/phone.jpg', dirtyJpeg, veryOld)
    putObject('projects/kept.jpg', dirtyJpeg, veryOld)
    const { client } = testDb.current!
    const query = client.query.bind(client)
    const failing = vi
      .spyOn(client, 'query')
      .mockImplementation((statement: string, ...rest: unknown[]) =>
        statement.includes('removed(key)')
          ? Promise.reject(new Error('db down'))
          : (query as (...args: unknown[]) => never)(statement, ...rest)
      )
    const startedAt = new Date()

    // 첫날은 참조를 읽지 못해 지우지 못했다. 그날은 다시 쓰지도 않는다.
    await runStoredImageMaintenance(startedAt)
    expect(fakeR2.replaceImage).not.toHaveBeenCalled()

    failing.mockRestore()
    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))

    expect(bucket.has('users/gone-member/phone.jpg')).toBe(false)
    expect(await exifOf('projects/kept.jpg')).not.toContain('SecretPhone')
  })

  it('deletes nothing when no stored row uses any object under users/', async () => {
    // 다른 환경의 DB가 이 버킷을 함께 쓰는 경우다. 이 DB에서 쓰이지 않는다고 지우면 남의 사진이 지워진다.
    putObject('users/m1/a.png', cleanPng, veryOld)
    putObject('users/m2/b.png', cleanPng, veryOld)

    await runStoredImageMaintenance(new Date())

    expect(fakeR2.deleteImage).not.toHaveBeenCalled()
    expect(bucket.size).toBe(2)
    expect(await taskOf(DELETE_ORPHANS_TASK)).toMatchObject({
      result: { usersOrphans: 2, usersReferenced: 0 },
    })
    // 지우지 않고 닫혔어도 메타데이터 정리는 이어진다.
    expect((await taskOf(STRIP_METADATA_TASK))!.finishedAt).not.toBeNull()
  })

  it('deletes nothing when the references cannot be checked, and runs again later', async () => {
    await useOnePhoto()
    putObject('users/gone-member/old.png', cleanPng, veryOld)
    const { client } = testDb.current!
    const query = client.query.bind(client)
    const failing = vi
      .spyOn(client, 'query')
      .mockImplementation((statement: string, ...rest: unknown[]) =>
        statement.includes('removed(key)')
          ? Promise.reject(new Error('db down'))
          : (query as (...args: unknown[]) => never)(statement, ...rest)
      )
    const startedAt = new Date()

    await runStoredImageMaintenance(startedAt)

    expect(fakeR2.deleteImage).not.toHaveBeenCalled()
    expect((await taskOf(DELETE_ORPHANS_TASK))!.finishedAt).toBeNull()

    failing.mockRestore()
    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))

    expect(bucket.has('users/gone-member/old.png')).toBe(false)
    expect(bucket.has(`users/${userId}/mine.png`)).toBe(true)
    expect((await taskOf(DELETE_ORPHANS_TASK))!.finishedAt).not.toBeNull()
  })

  it('keeps a photo that came into use after it was counted', async () => {
    await stripAlreadyDone()
    await useOnePhoto()
    putObject('users/m9/late.png', cleanPng, veryOld)
    // 세는 단계가 끝난 뒤에 저장된 행이 이 사진을 쓰기 시작한다.
    const list = fakeR2.listImages.getMockImplementation()!
    let listed = 0
    fakeR2.listImages.mockImplementation(async (...args) => {
      listed += 1
      // 1~3번째는 세는 단계(projects, sessions, users), 4번째가 지우는 단계다.
      if (listed === 4) {
        await run(
          `INSERT INTO "announcements" ("title", "body") VALUES ('N', $1)`,
          [url('users/m9/late.png')]
        )
      }
      return list(...args)
    })

    await runStoredImageMaintenance(new Date())
    fakeR2.listImages.mockImplementation(list)

    expect(bucket.has('users/m9/late.png')).toBe(true)
    expect((await taskOf(DELETE_ORPHANS_TASK))!.result).toMatchObject({
      usersOrphans: 1,
    })
    expect((await taskOf(DELETE_ORPHANS_TASK))!.result).not.toHaveProperty(
      'deleted'
    )
  })

  it('goes on after an object cannot be deleted, and runs again later', async () => {
    await useOnePhoto()
    putObject('users/a/old.png', cleanPng, veryOld)
    putObject('users/b/old.png', cleanPng, veryOld)
    fakeR2.deleteImage.mockRejectedValueOnce(new Error('R2 timeout'))
    const startedAt = new Date()

    await runStoredImageMaintenance(startedAt)

    expect(bucket.has('users/a/old.png')).toBe(true)
    expect(bucket.has('users/b/old.png')).toBe(false)
    expect((await taskOf(DELETE_ORPHANS_TASK))!.finishedAt).toBeNull()

    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))

    expect(bucket.has('users/a/old.png')).toBe(false)
    expect((await taskOf(DELETE_ORPHANS_TASK))!.finishedAt).not.toBeNull()
  })

  it('continues deleting from the saved cursor after the process stopped', async () => {
    await stripAlreadyDone()
    await useOnePhoto()
    // 한 묶음은 50개다.
    const keys = Array.from(
      { length: 80 },
      // 회원 ID(UUID) 폴더보다 앞에 오는 이름이라 첫 묶음이 이 사진들로만 찬다.
      (_, index) => `users/-old/${String(index).padStart(3, '0')}.png`
    )
    for (const key of keys) putObject(key, cleanPng, veryOld)
    const list = fakeR2.listImages.getMockImplementation()!
    // 세는 단계: projects 1, sessions 1, users 2. 지우는 단계의 두 번째 묶음에서 죽는다.
    for (let call = 0; call < 5; call += 1) {
      fakeR2.listImages.mockImplementationOnce(list)
    }
    fakeR2.listImages.mockRejectedValueOnce(new Error('process stopped'))
    const startedAt = new Date()

    await runStoredImageMaintenance(startedAt)

    expect(fakeR2.deleteImage).toHaveBeenCalledTimes(50)
    expect(await taskOf(DELETE_ORPHANS_TASK)).toMatchObject({
      cursor: `delete:${keys[49]}`,
      finishedAt: null,
    })

    await runStoredImageMaintenance(new Date(startedAt.getTime() + DAY))

    expect([...bucket.keys()]).toEqual([`users/${userId}/mine.png`])
    const task = await taskOf(DELETE_ORPHANS_TASK)
    expect(task!.finishedAt).not.toBeNull()
    expect(task!.result).toMatchObject({ deleted: 80, usersReferenced: 1 })
  })
})
