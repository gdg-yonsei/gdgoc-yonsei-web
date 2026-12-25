/**
 * 응답 뒤에 도는 정리와 매일 도는 정리(Cron Trigger)가 실제 Worker에서 끝까지 되는지 본다. 실패해도 방문자에게는 보이지
 * 않는다. 이미지는 로컬 R2에 두고 앱과 같은 S3 요청으로 확인한다. 메일은 mails.spec.ts에 있다.
 */
import { randomUUID } from 'node:crypto'
import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { createDatabase } from '../../db/client'
import { analyticsSessions } from '../../db/schema/analytics'
import { maintenanceTasks } from '../../db/schema/maintenance-tasks'
import { mcpImageUpload } from '../../db/schema/mcp-image-upload'
import { oauthClient } from '../../db/schema/oauth'
import { users } from '../../db/schema/users'
import { d1At, e2eDatabase, migrate } from './helpers/database'
import { withOwnWorker } from './helpers/own-worker'
import { expect, test } from './helpers/test'
import { ADMIN_STORAGE_STATE } from './setup/constants'
import {
  E2E_BASE_URL,
  E2E_PORT,
  E2E_WORKER_ENV,
  localR2Endpoint,
} from './setup/worker-env'

const DAY_MS = 24 * 60 * 60 * 1000

function imagesAt(origin: string) {
  const client = new S3Client({
    region: 'auto',
    endpoint: localR2Endpoint(origin),
    forcePathStyle: true,
    credentials: {
      accessKeyId: E2E_WORKER_ENV.R2_ACCESS_KEY,
      secretAccessKey: E2E_WORKER_ENV.R2_SECRET_KEY,
    },
  })
  const Bucket = E2E_WORKER_ENV.R2_BUCKET_NAME
  return {
    put: (Key: string, Body: Buffer) =>
      client.send(
        new PutObjectCommand({ Bucket, Key, Body, ContentType: 'image/jpeg' })
      ),
    get: async (Key: string) => {
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }))
      return Buffer.from(await Body!.transformToByteArray())
    },
    keys: async () =>
      (
        (await client.send(new ListObjectsV2Command({ Bucket }))).Contents ?? []
      ).map(({ Key }) => Key),
  }
}

/** 촬영 기기가 적힌 사진. */
const photo = () =>
  sharp({
    create: { width: 40, height: 30, channels: 3, background: '#4285f4' },
  })
    .withExif({ IFD0: { Make: 'SecretCamera' } })
    .jpeg()
    .toBuffer()

test.describe('after a response', () => {
  test.use({ storageState: ADMIN_STORAGE_STATE })

  test('asking for an upload address removes abandoned uploads', async ({
    page,
  }) => {
    const images = imagesAt(E2E_BASE_URL)
    const id = randomUUID()
    const objectKey = `projects/abandoned-${id}.jpg`
    await images.put(objectKey, await photo())
    await e2eDatabase.insert(mcpImageUpload).values({
      id,
      objectKey,
      kind: 'web',
      sizeBytes: 1,
      createdAt: new Date(Date.now() - 2 * DAY_MS),
      expiresAt: new Date(Date.now() - DAY_MS),
    })

    const response = await page.request.post('/api/admin/projects/main-image', {
      headers: { origin: E2E_BASE_URL },
      data: { fileName: 'photo.jpg', type: 'image/jpeg', size: 1000 },
    })
    expect(response.status()).toBe(200)

    await expect.poll(images.keys).not.toContain(objectKey)
    await expect
      .poll(async () => {
        const [row] = await e2eDatabase
          .select()
          .from(mcpImageUpload)
          .where(eq(mcpImageUpload.id, id))
        return row === undefined || row.completedAt !== null
      })
      .toBe(true)
  })
})

test('the daily job finishes every cleanup', async () => {
  // 이미지 정리는 운영 배포에서만 돈다. 주소만 운영처럼 두고 버킷과 D1은 이 테스트의 로컬 것이다.
  const imageUrl = 'https://image.gdgyonsei.moveto.kr/'
  const port = E2E_PORT + 600
  const overrides = {
    BETTER_AUTH_URL: 'https://site.example',
    NEXT_PUBLIC_SITE_URL: 'https://site.example',
    NEXT_PUBLIC_IMAGE_URL: imageUrl,
    R2_LOCAL_ENDPOINT: localR2Endpoint(`http://localhost:${port.toString()}`),
  }

  await withOwnWorker(port, overrides, async (origin) => {
    const d1 = d1At(origin)
    const db = createDatabase(d1)
    const images = imagesAt(origin)
    await migrate(d1)

    const old = new Date('2020-01-01T00:00:00Z')
    await db.insert(analyticsSessions).values({
      id: randomUUID(),
      visitorId: randomUUID(),
      startedAt: old,
      lastSeenAt: old,
      isNewVisitor: true,
      isInternal: false,
      landingPath: '/',
      channel: 'direct',
      deviceType: 'desktop',
      browser: 'Chrome',
      os: 'macOS',
      country: 'KR',
    })
    await db.insert(oauthClient).values({
      id: 'unused-client',
      clientId: 'unused-client',
      redirectUris: [],
      createdAt: old,
      updatedAt: old,
    })
    await db.insert(users).values({
      id: 'member',
      name: 'Member',
      email: 'member@example.com',
      image: `${imageUrl}users/used.jpg`,
    })
    await db.insert(mcpImageUpload).values({
      objectKey: 'projects/abandoned.jpg',
      kind: 'web',
      sizeBytes: 1,
      createdAt: old,
      expiresAt: old,
    })
    const original = await photo()
    expect(original.includes('SecretCamera')).toBe(true)
    for (const key of [
      'users/used.jpg',
      'users/unused.jpg',
      'projects/abandoned.jpg',
    ]) {
      await images.put(key, original)
    }

    // 방금 올린 사진도 하루가 지난 것으로 보이도록 이틀 뒤에 불린 것처럼 부른다. 탐색기 API의 같은 기능은 이름이 같은
    // 다른 로컬 Worker를 부를 수 있어 쓰지 않는다.
    const time = (Date.now() + 2 * DAY_MS).toString()
    const response = await fetch(
      `${origin}/cdn-cgi/local/scheduled?time=${time}`
    )
    expect(await response.text()).toBe('ok')

    expect(await db.select().from(analyticsSessions)).toEqual([])
    expect(await db.select().from(oauthClient)).toEqual([])
    expect(await images.keys()).toEqual(['users/used.jpg'])
    expect((await images.get('users/used.jpg')).includes('SecretCamera')).toBe(
      false
    )
    const tasks = await db.select().from(maintenanceTasks)
    expect(
      tasks.map(({ name, finishedAt }) => [name, finishedAt !== null]).sort()
    ).toEqual([
      ['delete-orphan-profile-images-v1', true],
      ['strip-image-metadata-v1', true],
    ])
  })
})
