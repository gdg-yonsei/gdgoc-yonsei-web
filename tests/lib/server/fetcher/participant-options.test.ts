// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { storedRole, users, type Role } from '@/db/schema/users'
import { usersToParts } from '@/db/schema/users-to-parts'
import { matchesMembershipFilter } from '@/lib/admin/member-options'
import { emptyTables, getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => {
  const helper = await import('@/tests/helpers/d1-test-db')
  return { db: (await helper.getTestDb()).db }
})

import { getParticipantOptions } from '@/lib/server/fetcher/admin/get-participant-options'

type Membership = [partId: number, userType: 'Core' | 'Primary' | 'Secondary']

async function addMember(id: string, role: Role, memberships: Membership[]) {
  const { db } = await getTestDb()
  await db.insert(users).values({
    id,
    name: id,
    email: `${id}@example.com`,
    image: `https://cdn.example/users/${id}.png`,
    firstName: 'First',
    firstNameKo: '이름',
    lastName: 'Last',
    lastNameKo: '성',
    ...storedRole(role),
  })
  if (memberships.length === 0) return
  await db.insert(usersToParts).values(
    memberships.map(([partId, userType]) => ({
      userId: id,
      partId,
      userType,
    }))
  )
}

const CLOUD_1 = 1
const AI_2 = 2
const WEB_2 = 3

beforeEach(async () => {
  await emptyTables()
  const { db } = await getTestDb()
  await db.insert(generations).values([
    { id: 1, name: 'gen-1', startDate: '2024-09-01', endDate: '2025-08-31' },
    { id: 2, name: 'gen-2', startDate: '2025-09-01', endDate: null },
  ])
  await db.insert(parts).values([
    { id: CLOUD_1, name: 'Cloud', generationsId: 1 },
    { id: AI_2, name: 'AI', generationsId: 2 },
    { id: WEB_2, name: 'Web', generationsId: 2 },
  ])
})

describe('getParticipantOptions', () => {
  it('sends the browser only the fields the picker draws, for every generation', async () => {
    await addMember('a', 'CORE', [
      [CLOUD_1, 'Primary'],
      [WEB_2, 'Primary'],
    ])

    const options = await getParticipantOptions()

    // 역할과 이미지는 선택기가 쓰지 않으므로 보내지 않는다.
    expect(options).toEqual([
      {
        id: 'a',
        name: 'a',
        firstName: 'First',
        firstNameKo: '이름',
        lastName: 'Last',
        lastNameKo: '성',
        isForeigner: false,
        memberships: [
          { generationId: 2, generation: 'gen-2', part: 'Web' },
          { generationId: 1, generation: 'gen-1', part: 'Cloud' },
        ],
      },
    ])
  })

  it('finds a member by a second part of the same generation', async () => {
    await addMember('a', 'MEMBER', [
      [AI_2, 'Secondary'],
      [WEB_2, 'Primary'],
    ])

    const [member] = await getParticipantOptions()

    expect(
      ['AI', 'Web'].filter((part) =>
        matchesMembershipFilter(member!.memberships, 'gen-2', part)
      )
    ).toEqual(['AI', 'Web'])
    // 파트를 고르지 않았을 때 이름 아래에 보이는 소속은 주 소속이다.
    expect(member!.memberships[0]).toMatchObject({ part: 'Web' })
  })

  it('lists approved members once, the newest generation first', async () => {
    await addMember('no-part', 'MEMBER', [])
    await addMember('old', 'MEMBER', [[CLOUD_1, 'Primary']])
    await addMember('both', 'MEMBER', [
      [AI_2, 'Secondary'],
      [WEB_2, 'Primary'],
      [CLOUD_1, 'Primary'],
    ])
    await addMember('ai', 'MEMBER', [[AI_2, 'Primary']])
    await addMember('waiting', 'UNVERIFIED', [])

    const options = await getParticipantOptions()

    expect(options.map(({ id }) => id)).toEqual([
      'ai',
      'both',
      'old',
      'no-part',
    ])
  })
})
