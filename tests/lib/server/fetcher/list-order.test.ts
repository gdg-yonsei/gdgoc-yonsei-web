// @vitest-environment node
/** 빈 값과 대소문자가 섞인 목록의 순서. SQLite의 기본 순서는 화면이 기대하는 순서와 다르다. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import { emptyTables, getTestDb } from '@/tests/helpers/d1-test-db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { sessions } from '@/db/schema/sessions'
import { users } from '@/db/schema/users'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import { getPartMemberOptions } from '@/lib/server/fetcher/admin/get-part-member-options'
import { getParts } from '@/lib/server/fetcher/admin/get-parts'
import { getSessions } from '@/lib/server/fetcher/admin/get-sessions'

const { db } = await getTestDb()

beforeEach(async () => {
  await emptyTables()
  await db
    .insert(generations)
    .values(['1st', '2nd'].map((name) => ({ name, startDate: '2026-01-01' })))
  await db.insert(users).values(
    ['bob', 'Zoe', 'Ada', '가영'].map((name) => ({
      name,
      email: `${name}@example.com`,
      role: 'MEMBER' as const,
    }))
  )
})

describe('admin list order', () => {
  it('puts sessions without a start time first, then the latest', async () => {
    const [author] = await db.select({ id: users.id }).from(users).limit(1)
    await db.insert(sessions).values(
      [
        ['old', new Date('2026-01-01')],
        ['undecided', null],
        ['new', new Date('2026-06-01')],
      ].map(([name, startAt]) => ({
        name: name as string,
        nameKo: name as string,
        authorId: author!.id,
        startAt: startAt as Date | null,
      }))
    )
    const list = await getSessions({ kind: 'all' })
    expect(list.map((session) => session.name)).toEqual([
      'undecided',
      'new',
      'old',
    ])
    expect(list[0]).toMatchObject({ participantCount: 0 })
  })

  it('puts parts without a generation first, then the latest generation', async () => {
    await db.insert(parts).values([
      { name: 'first', generationsId: 1 },
      { name: 'none', generationsId: null },
      { name: 'second', generationsId: 2 },
    ])
    const list = await getParts({ kind: 'all' })
    expect(list.map((part) => part.name)).toEqual(['none', 'second', 'first'])
  })

  it('lists member options in reading order whatever the letter case', async () => {
    expect((await getPartMemberOptions()).map(({ name }) => name)).toEqual([
      'Ada',
      'bob',
      'Zoe',
      '가영',
    ])
  })
})
