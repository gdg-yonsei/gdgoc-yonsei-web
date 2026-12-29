// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announcements } from '@/db/schema/announcements'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { users } from '@/db/schema/users'
import {
  emptyTables,
  failQueries,
  getTestDb,
  queryLog,
} from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  findReferencedImageKeys,
  findReferencedImageKeysOrThrow,
} from '@/lib/server/storage/image-references'

const IMAGE = 'https://cdn.example/'

const { db } = await getTestDb()
let recover = () => {}

beforeEach(async () => {
  await emptyTables()
  await db
    .insert(users)
    .values({ id: 'me', name: 'Me', email: 'me@example.com' })
  await db.insert(generations).values({ name: '1st', startDate: '2026-01-01' })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  recover()
  vi.restoreAllMocks()
})

const addProject = (columns: Partial<typeof projects.$inferInsert>) =>
  db
    .insert(projects)
    .values({ name: 'P', authorId: 'me', generationId: 1, ...columns })
const addSession = (columns: Partial<typeof sessions.$inferInsert>) =>
  db
    .insert(sessions)
    .values({ name: 'S', nameKo: 'S', authorId: 'me', ...columns })

describe('findReferencedImageKeys', () => {
  it('reports the keys that an image column of any table still uses', async () => {
    await addProject({ mainImage: `${IMAGE}projects/main.png` })
    await addProject({ images: [`${IMAGE}projects/gallery.png?v=2`] })
    await addSession({ mainImage: `${IMAGE}sessions/main.png` })
    await addSession({ images: [`${IMAGE}sessions/gallery.png`] })
    await db.update(users).set({ image: 'users/me.png' })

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
    await addProject({ content: `![shot](${IMAGE}projects/body-en.png)` })
    await addProject({ contentKo: `![shot](${IMAGE}projects/body-ko.png)` })
    await addSession({ description: `![slide](${IMAGE}sessions/body-en.png)` })
    await addSession({
      descriptionKo: `![slide](${IMAGE}sessions/body-ko.png)`,
    })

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

  it('keeps an image that only a summary, a link, a part or an announcement mentions', async () => {
    // 업로드 정리는 여기서 빠진 열에만 적힌 이미지를 쓰지 않는 것으로 보고 지운다.
    await addProject({ description: `See ${IMAGE}projects/summary-en.png` })
    await addProject({ descriptionKo: `See ${IMAGE}projects/summary-ko.png` })
    await addProject({
      repoUrl: `${IMAGE}projects/repo.png`,
      demoUrl: `${IMAGE}projects/demo.png`,
    })
    await db.insert(parts).values({
      name: 'Web',
      ...{ description: `Logo: ${IMAGE}sessions/part.png` },
    })
    await db.insert(announcements).values({
      title: 'N',
      ...{ body: `Poster: ${IMAGE}sessions/notice.png` },
    })
    const used = [
      'projects/demo.png',
      'projects/repo.png',
      'projects/summary-en.png',
      'projects/summary-ko.png',
      'sessions/notice.png',
      'sessions/part.png',
    ]

    const referenced = await findReferencedImageKeys([
      ...used,
      'sessions/orphan.png',
    ])

    expect([...referenced].sort()).toEqual(used)
  })

  it('checks every key in one query, however many keys there are', async () => {
    // 키마다 조회를 보내면 이미지 100장을 뺀 수정 한 번이 전체 읽기 300개를 동시에 실행한다.
    const keys = Array.from({ length: 101 }, (_, i) => `projects/${i}.png`)
    await addProject({ mainImage: `${IMAGE}projects/100.png` })
    queryLog.length = 0

    const referenced = await findReferencedImageKeys([...keys, keys[0]!])

    expect([...referenced]).toEqual(['projects/100.png'])
    expect(queryLog).toHaveLength(1)
  })

  it('treats every key as referenced when the lookup fails, so nothing is deleted', async () => {
    recover = failQueries(/as removed/)

    const referenced = await findReferencedImageKeys([
      'projects/a.png',
      'sessions/b.png',
    ])

    expect([...referenced].sort()).toEqual(['projects/a.png', 'sessions/b.png'])
  })

  it('reports a failed lookup to callers that must not record a guess', async () => {
    recover = failQueries(/as removed/)

    await expect(
      findReferencedImageKeysOrThrow(['projects/a.png'])
    ).rejects.toThrow()
  })

  it('does not query when there is nothing to check', async () => {
    queryLog.length = 0
    expect((await findReferencedImageKeys([])).size).toBe(0)
    expect(queryLog).toEqual([])
  })
})
