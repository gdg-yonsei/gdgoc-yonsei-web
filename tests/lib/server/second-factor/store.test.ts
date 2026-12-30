// @vitest-environment node
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  saveChallenge,
  saveGrant,
  takeChallenge,
  takeGrant,
} from '@/lib/server/second-factor/store'

const MINUTE = 60 * 1000

beforeAll(async () => {
  await getTestDb()
}, 60_000)

let session: string
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  session = crypto.randomUUID()
})
afterEach(() => vi.useRealTimers())

const wait = (ms: number) => vi.setSystemTime(Date.now() + ms)

describe('grant', () => {
  it('한 번만 쓸 수 있다', async () => {
    await saveGrant(session, 'delete a')
    expect(await takeGrant(session, 'delete a')).toBe(true)
    expect(await takeGrant(session, 'delete a')).toBe(false)
  })

  it('동시에 써도 하나만 받는다', async () => {
    await saveGrant(session, 'delete a')
    const taken = await Promise.all(
      Array.from({ length: 5 }, () => takeGrant(session, 'delete a'))
    )
    expect(taken.filter(Boolean)).toHaveLength(1)
  })

  it('다른 세션과 다른 목적에는 쓸 수 없고, 그 시도가 확인을 없애지도 않는다', async () => {
    await saveGrant(session, 'delete a')
    expect(await takeGrant(crypto.randomUUID(), 'delete a')).toBe(false)
    expect(await takeGrant(session, 'delete b')).toBe(false)
    expect(await takeGrant(session, 'delete a')).toBe(true)
  })

  it('2분이 지나면 쓸 수 없다', async () => {
    await saveGrant(session, 'delete a')
    wait(2 * MINUTE - 1)
    expect(await takeGrant(session, 'delete a')).toBe(true)

    await saveGrant(session, 'delete a')
    wait(2 * MINUTE)
    expect(await takeGrant(session, 'delete a')).toBe(false)
  })

  it('다시 확인하면 만료된 확인을 새것으로 바꾼다', async () => {
    await saveGrant(session, 'delete a')
    wait(3 * MINUTE)
    await saveGrant(session, 'delete a')
    expect(await takeGrant(session, 'delete a')).toBe(true)
  })
})

describe('challenge', () => {
  it('마지막에 만든 것만 한 번 꺼낸다', async () => {
    await saveChallenge(session, 'delete a', 'first')
    await saveChallenge(session, 'delete a', 'second')
    expect(await takeChallenge(session, 'delete a')).toBe('second')
    expect(await takeChallenge(session, 'delete a')).toBeNull()
  })

  it('5분이 지나면 꺼낼 수 없다', async () => {
    await saveChallenge(session, 'delete a', 'value')
    wait(5 * MINUTE)
    expect(await takeChallenge(session, 'delete a')).toBeNull()
  })

  it('확인을 마친 표시로 쓸 수 없다', async () => {
    await saveChallenge(session, 'delete a', 'value')
    expect(await takeGrant(session, 'delete a')).toBe(false)
  })
})
