import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// 태그 정리는 직접 쓴 SQL이라 실제 Postgres 문법으로 검증한다. 쓰는 표만 만든다.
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

import {
  getTagNames,
  syncProjectTags,
} from '@/lib/server/services/admin/project-tags'

const MINE = '00000000-0000-4000-8000-000000000001'
const THEIRS = '00000000-0000-4000-8000-000000000002'

beforeAll(async () => {
  const client = new PGlite()
  await client.exec(`
    CREATE TABLE "tags" ("id" serial PRIMARY KEY, "name" text NOT NULL UNIQUE);
    CREATE TABLE "projects_to_tags" (
      "project_id" uuid NOT NULL,
      "tag_id" integer NOT NULL REFERENCES "tags"("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `)
  testDb.current = { client, db: drizzle(client) }
})

beforeEach(async () => {
  await testDb.current!.client.exec(
    'TRUNCATE "projects_to_tags", "tags" RESTART IDENTITY CASCADE'
  )
})

// 프로젝트 저장과 같은 방식으로, 한 트랜잭션 안에서 태그를 맞춘다.
const save = (projectId: string, names: string[]) =>
  testDb.current!.db.transaction((tx) =>
    syncProjectTags(projectId, names, tx as never)
  )

describe('syncProjectTags', () => {
  it('removes tags that no project uses once a save drops them', async () => {
    // 저장할 때마다 새 태그 12개를 넣는 방법으로 전역 태그 표를 끝없이 키울 수 없어야 한다.
    for (let round = 0; round < 5; round++) {
      await save(
        MINE,
        Array.from({ length: 12 }, (_, index) => `junk-${round}-${index}`)
      )
    }
    await save(MINE, ['Next.js'])

    expect(await getTagNames()).toEqual(['Next.js'])
  })

  it('keeps a dropped tag that another project still uses', async () => {
    await save(THEIRS, ['React', 'Drizzle'])
    await save(MINE, ['React', 'Tailwind'])

    await save(MINE, [])

    expect(await getTagNames()).toEqual(['Drizzle', 'React'])
  })

  it('reuses an existing tag whatever its letter case', async () => {
    await save(THEIRS, ['Next.js'])
    await save(MINE, ['next.js'])

    expect(await getTagNames()).toEqual(['Next.js'])
    const links = await testDb.current!.client.query(
      'SELECT count(*)::int AS count FROM "projects_to_tags"'
    )
    expect(links.rows).toEqual([{ count: 2 }])
  })
})
