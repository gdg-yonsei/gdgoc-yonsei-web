// @vitest-environment node
/** 세션 신청의 정원 확인을 로컬 D1에서 확인한다. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sessions } from '@/db/schema/sessions'
import { userToSession } from '@/db/schema/user-to-session'
import { users } from '@/db/schema/users'
import {
  emptyTables,
  getTestDb,
  interleave,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
vi.mock('@/lib/server/after-response', () => ({ runAfterResponse: vi.fn() }))

import { registerForSession } from '@/lib/server/services/admin/sessions/registration'
import type { Actor } from '@/lib/server/services/admin/types'

const { db } = await getTestDb()
const SESSION_ID = '00000000-0000-4000-8000-000000000001'
const member = (userId: string): Actor => ({
  userId,
  role: 'MEMBER',
  scopes: 'session',
  via: 'web',
})
const IDS = ['a', 'b', 'c', 'd']

beforeEach(async () => {
  await emptyTables()
  await db.insert(users).values(
    IDS.map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
      role: 'MEMBER' as const,
    }))
  )
  await db.insert(sessions).values({
    id: SESSION_ID,
    name: 'S',
    nameKo: 'S',
    authorId: 'a',
    internalOpen: true,
    maxCapacity: 2,
    endAt: new Date('2099-01-01T00:00:00Z'),
  })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('registering for a session', () => {
  it('refuses when someone else takes the last seat just before the insert', async () => {
    await db
      .insert(userToSession)
      .values({ userId: 'a', sessionId: SESSION_ID })
    interleave(/insert into "userToSession"/, () =>
      registerForSession(member('b'), SESSION_ID)
    )

    await expect(
      registerForSession(member('c'), SESSION_ID)
    ).resolves.toMatchObject({
      ok: false,
      code: 'CONFLICT',
      message: 'Session is full',
    })
    expect(takePendingInterleave()).toBe(false)
    expect(await db.$count(userToSession)).toBe(2)
  })

  it('fills exactly the capacity when everyone registers at once', async () => {
    const results = await Promise.all(
      IDS.map((id) => registerForSession(member(id), SESSION_ID))
    )
    expect(results.filter((result) => result.ok)).toHaveLength(2)
    expect(await db.$count(userToSession)).toBe(2)
  })

  it('stores the same member once when they register twice at once', async () => {
    const results = await Promise.all([
      registerForSession(member('a'), SESSION_ID),
      registerForSession(member('a'), SESSION_ID),
    ])
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(await db.$count(userToSession)).toBe(1)
  })
})
