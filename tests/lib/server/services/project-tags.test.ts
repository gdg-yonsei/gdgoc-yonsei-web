// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import {
  emptyTables,
  getTestDb,
  interleave,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'
import { runBatch } from '@/db/batch'
import { generations } from '@/db/schema/generations'
import { projects } from '@/db/schema/projects'
import { projectsToTags } from '@/db/schema/projects-to-tags'
import { users } from '@/db/schema/users'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  getTagNames,
  projectTagStatements,
} from '@/lib/server/services/admin/project-tags'

const MINE = '00000000-0000-4000-8000-000000000001'
const THEIRS = '00000000-0000-4000-8000-000000000002'
const { db } = await getTestDb()

beforeEach(async () => {
  await emptyTables()
  await db
    .insert(users)
    .values({ id: 'me', name: 'Me', email: 'me@example.com' })
  await db.insert(generations).values({ name: '1st', startDate: '2026-01-01' })
  await db.insert(projects).values(
    [MINE, THEIRS].map((id) => ({
      id,
      name: id,
      authorId: 'me',
      generationId: 1,
    }))
  )
})

// 프로젝트 저장과 같은 방식으로, 한 batch로 태그를 맞춘다.
const save = async (projectId: string, names: string[]) =>
  runBatch(await projectTagStatements(projectId, names))

async function tagsOf(projectId: string) {
  const rows = await db.query.projectsToTags.findMany({
    where: (link, { eq }) => eq(link.projectId, projectId),
    with: { tag: true },
  })
  return rows.map((row) => row.tag.name).sort()
}

describe('projectTagStatements', () => {
  // Postgres의 uuid는 대소문자를 가리지 않았다. MCP 클라이언트가 대문자로 보낸 ID도 같은 프로젝트다.
  it('links tags to the project when its ID comes in upper case', async () => {
    const id = 'abcdefab-0000-4000-8000-000000000003'
    await db
      .insert(projects)
      .values({ id, name: 'Case', authorId: 'me', generationId: 1 })
    await save(id.toUpperCase(), ['Go'])
    expect(await tagsOf(id)).toEqual(['Go'])
  })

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
    await save(THEIRS, ['Next.js', 'Café'])
    // SQLite의 lower()는 ASCII만 바꾼다. 다른 글자도 같은 태그로 알아봐야 한다.
    await save(MINE, ['next.js', 'CAFÉ'])

    expect(await getTagNames()).toEqual(['Café', 'Next.js'])
    expect(await db.$count(projectsToTags)).toBe(4)
  })

  it('keeps a tag that another save deletes just before this one links it', async () => {
    await save(THEIRS, ['React'])
    interleave(/insert into "tags"/, () => save(THEIRS, []))

    await save(MINE, ['React'])

    expect(takePendingInterleave()).toBe(false)
    expect(await tagsOf(MINE)).toEqual(['React'])
  })

  it('reuses a tag that another save creates just before this one does', async () => {
    interleave(/insert into "tags"/, () => save(THEIRS, ['Next.js']))

    await save(MINE, ['next.js'])

    expect(takePendingInterleave()).toBe(false)
    expect(await getTagNames()).toEqual(['Next.js'])
    expect(await tagsOf(MINE)).toEqual(['Next.js'])
  })

  it('lists tags in reading order, not with every capital first', async () => {
    await save(MINE, ['Zod', 'astro', 'React'])
    expect(await getTagNames()).toEqual(['astro', 'React', 'Zod'])
  })
})
