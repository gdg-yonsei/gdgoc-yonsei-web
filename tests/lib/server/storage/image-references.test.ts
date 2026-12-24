import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

// 참조 확인은 직접 쓴 SQL이라 실제 Postgres 문법으로 검증한다. 쓰는 열만 있는 표를 만든다.
const testDb = vi.hoisted(() => ({
  current: null as null | {
    client: import('@electric-sql/pglite').PGlite
    db: ReturnType<typeof import('drizzle-orm/pglite').drizzle>
  },
}))
vi.mock('@/db', () => ({
  get db() {
    return testDb.current!.db
  },
}))

import { findReferencedImageKeys } from '@/lib/server/storage/image-references'

const IMAGE = 'https://cdn.example/'

beforeAll(async () => {
  const client = new PGlite()
  await client.exec(`
    CREATE TABLE "projects" ("id" serial PRIMARY KEY, "mainImage" text NOT NULL DEFAULT '', "images" jsonb NOT NULL DEFAULT '[]', "content" text NOT NULL DEFAULT '', "contentKo" text NOT NULL DEFAULT '');
    CREATE TABLE "sessions" ("id" serial PRIMARY KEY, "mainImage" text NOT NULL DEFAULT '', "images" jsonb NOT NULL DEFAULT '[]', "description" text, "descriptionKo" text);
    CREATE TABLE "user" ("id" serial PRIMARY KEY, "image" text);
  `)
  testDb.current = { client, db: drizzle(client) }
})

beforeEach(async () => {
  await testDb.current!.client.exec(
    'TRUNCATE "projects", "sessions", "user" RESTART IDENTITY'
  )
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const run = (statement: string, params: unknown[] = []) =>
  testDb.current!.client.query(statement, params)

describe('findReferencedImageKeys', () => {
  it('reports the keys that an image column of any table still uses', async () => {
    await run(`INSERT INTO "projects" ("mainImage") VALUES ($1)`, [
      `${IMAGE}projects/main.png`,
    ])
    await run(`INSERT INTO "projects" ("images") VALUES ($1)`, [
      JSON.stringify([`${IMAGE}projects/gallery.png?v=2`]),
    ])
    await run(`INSERT INTO "sessions" ("mainImage") VALUES ($1)`, [
      `${IMAGE}sessions/main.png`,
    ])
    await run(`INSERT INTO "sessions" ("images") VALUES ($1)`, [
      JSON.stringify([`${IMAGE}sessions/gallery.png`]),
    ])
    await run(`INSERT INTO "user" ("image") VALUES ($1)`, ['users/me.png'])

    const referenced = await findReferencedImageKeys([
      'projects/main.png',
      'projects/gallery.png',
      'sessions/main.png',
      'sessions/gallery.png',
      'users/me.png',
      'projects/orphan.png',
    ])

    expect([...referenced].sort()).toEqual([
      'projects/gallery.png',
      'projects/main.png',
      'sessions/gallery.png',
      'sessions/main.png',
      'users/me.png',
    ])
  })

  it('keeps an image that is used only inside a Markdown body', async () => {
    // 본문에만 넣은 이미지를 남이 자기 항목에 넣었다 빼는 방법으로 지울 수 없어야 한다.
    await run(`INSERT INTO "projects" ("content") VALUES ($1)`, [
      `![shot](${IMAGE}projects/body-en.png)`,
    ])
    await run(`INSERT INTO "projects" ("contentKo") VALUES ($1)`, [
      `![shot](${IMAGE}projects/body-ko.png)`,
    ])
    await run(`INSERT INTO "sessions" ("description") VALUES ($1)`, [
      `![slide](${IMAGE}sessions/body-en.png)`,
    ])
    await run(`INSERT INTO "sessions" ("descriptionKo") VALUES ($1)`, [
      `![slide](${IMAGE}sessions/body-ko.png)`,
    ])

    const referenced = await findReferencedImageKeys([
      'projects/body-en.png',
      'projects/body-ko.png',
      'sessions/body-en.png',
      'sessions/body-ko.png',
      'sessions/orphan.png',
    ])

    expect([...referenced].sort()).toEqual([
      'projects/body-en.png',
      'projects/body-ko.png',
      'sessions/body-en.png',
      'sessions/body-ko.png',
    ])
  })

  it('checks every key in one query, however many keys there are', async () => {
    // 키마다 조회를 보내면 이미지 100장을 뺀 수정 한 번이 전체 읽기 300개를 동시에 실행한다.
    const query = vi.spyOn(testDb.current!.client, 'query')
    const keys = Array.from({ length: 101 }, (_, i) => `projects/${i}.png`)
    await run(`INSERT INTO "projects" ("mainImage") VALUES ($1)`, [
      `${IMAGE}projects/100.png`,
    ])
    query.mockClear()

    const referenced = await findReferencedImageKeys([...keys, keys[0]!])

    expect([...referenced]).toEqual(['projects/100.png'])
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('treats every key as referenced when the lookup fails, so nothing is deleted', async () => {
    vi.spyOn(testDb.current!.client, 'query').mockRejectedValue(
      new Error('db down')
    )

    const referenced = await findReferencedImageKeys([
      'projects/a.png',
      'sessions/b.png',
    ])

    expect([...referenced].sort()).toEqual(['projects/a.png', 'sessions/b.png'])
  })

  it('does not query when there is nothing to check', async () => {
    const query = vi.spyOn(testDb.current!.client, 'query')
    expect((await findReferencedImageKeys([])).size).toBe(0)
    expect(query).not.toHaveBeenCalled()
  })
})
