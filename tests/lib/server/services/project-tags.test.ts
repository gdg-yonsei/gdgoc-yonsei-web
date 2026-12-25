// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import {
  emptyTables,
  getTestDb,
  interleave,
  rows,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'
import { guard, isGuardFailure } from '@/db/batch'
import { sql } from 'drizzle-orm'
import { generations } from '@/db/schema/generations'
import { projects } from '@/db/schema/projects'
import { projectsToTags } from '@/db/schema/projects-to-tags'
import { users } from '@/db/schema/users'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  getTagNames,
  saveWithProjectTags,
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

const save = (projectId: string, names: string[]) =>
  saveWithProjectTags(projectId, names, [])

async function tagsOf(projectId: string) {
  const rows = await db.query.projectsToTags.findMany({
    where: (link, { eq }) => eq(link.projectId, projectId),
    with: { tag: true },
  })
  return rows.map((row) => row.tag.name).sort()
}

describe('saveWithProjectTags', () => {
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

  // SQLite의 lower()는 É를 바꾸지 않아, batch 안에서는 두 이름이 같은 태그인지 알 수 없다.
  it('reuses a non-ASCII tag that another save creates just before this one does', async () => {
    interleave(/insert into "tags"/, () => save(THEIRS, ['Café']))

    await save(MINE, ['CAFÉ'])

    expect(takePendingInterleave()).toBe(false)
    expect(await getTagNames()).toEqual(['Café'])
    expect(await tagsOf(MINE)).toEqual(['Café'])
  })

  it('stores the other statements once when it has to start over', async () => {
    interleave(/insert into "tags"/, () => save(THEIRS, ['Go']))

    const id = '00000000-0000-4000-8000-000000000003'
    await saveWithProjectTags(
      id,
      ['Zod'],
      [
        db
          .insert(projects)
          .values({ id, name: 'New', authorId: 'me', generationId: 1 }),
      ]
    )

    expect(takePendingInterleave()).toBe(false)
    expect(await db.$count(projects)).toBe(3)
    expect(await tagsOf(id)).toEqual(['Zod'])
  })

  it('gives the guard failure of the other statements to the caller', async () => {
    await expect(
      saveWithProjectTags(MINE, ['Go'], [guard(sql`0`)])
    ).rejects.toSatisfy(isGuardFailure)
    expect(await getTagNames()).toEqual([])
  })

  it('stops with another error when tags keep changing', async () => {
    let round = 0
    const again = () => {
      interleave(/insert into "tags"/, async () => {
        again()
        // 이 문장은 위의 패턴에 맞지 않아 자기 자신을 다시 부르지 않는다.
        await rows('insert into tags (name) values (?)', `t${(round += 1)}`)
      })
    }
    again()
    const failure = await save(MINE, ['Go']).catch((error: unknown) => error)
    takePendingInterleave()
    expect(failure).toBeInstanceOf(Error)
    expect(isGuardFailure(failure)).toBe(false)
    expect(await tagsOf(MINE)).toEqual([])
  })

  it('lists tags in reading order, not with every capital first', async () => {
    await save(MINE, ['Zod', 'astro', 'React'])
    expect(await getTagNames()).toEqual(['astro', 'React', 'Zod'])
  })
})
