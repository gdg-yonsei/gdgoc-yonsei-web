// @vitest-environment node
/** 가상 인증기가 서명한 실제 응답으로 확인한다. 검증 라이브러리는 바꿔치기하지 않는다. */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { getTestDb, rows } from '@/tests/helpers/d1-test-db'
import {
  createAuthenticator,
  createUser,
  registerPasskey,
} from '@/tests/lib/server/second-factor/fixtures'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  passkeyOptions,
  verifyPasskey,
} from '@/lib/server/second-factor/passkey'

const PURPOSE = 'delete a'

beforeAll(async () => {
  await getTestDb()
}, 60_000)

let session: { id: string; userId: string }
let device: Awaited<ReturnType<typeof registerPasskey>>
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  session = { id: crypto.randomUUID(), userId: await createUser() }
  device = await registerPasskey(session.userId)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function challengeFor(purpose = PURPOSE, from = session) {
  return (await passkeyOptions(from, purpose))!.challenge
}

const storedCounter = async () =>
  (
    await rows<{ counter: number }>(
      'select counter from authenticator where credentialID = ?',
      device.id
    )
  )[0]!.counter

describe('passkeyOptions', () => {
  it('본인의 패스키만 담고 본인 확인을 요구한다', async () => {
    await registerPasskey(await createUser())
    expect(await passkeyOptions(session, PURPOSE)).toMatchObject({
      rpId: 'localhost',
      userVerification: 'required',
      allowCredentials: [
        {
          id: device.id,
          type: 'public-key',
          transports: ['internal', 'hybrid'],
        },
      ],
    })
  })

  it('등록한 패스키가 없으면 null이다', async () => {
    const userId = await createUser()
    expect(await passkeyOptions({ id: 's', userId }, PURPOSE)).toBeNull()
  })
})

describe('verifyPasskey', () => {
  it('본인의 패스키가 서명한 응답을 받고 counter를 저장한다', async () => {
    const response = device.respond({
      challenge: await challengeFor(),
      counter: 7,
    })
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(true)
    expect(await storedCounter()).toBe(7)
  })

  it('같은 응답을 두 번 받지 않는다', async () => {
    const response = device.respond({ challenge: await challengeFor() })
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(true)
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it('실패한 응답도 challenge를 쓴다', async () => {
    const challenge = await challengeFor()
    const unverified = device.respond({ challenge, userVerified: false })
    expect(await verifyPasskey(session, PURPOSE, unverified)).toBe(false)
    const response = device.respond({ challenge })
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it('기기가 본인 확인을 하지 않은 응답은 거부한다', async () => {
    const response = device.respond({
      challenge: await challengeFor(),
      userVerified: false,
    })
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it('다른 사람의 패스키는 거부한다', async () => {
    const other = await registerPasskey(await createUser())
    const response = other.respond({ challenge: await challengeFor() })
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it('본인 패스키의 ID에 다른 키로 서명한 응답은 거부한다', async () => {
    const forged = createAuthenticator().respond({
      challenge: await challengeFor(),
    })
    const response = { ...forged, id: device.id, rawId: device.id }
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it('다른 목적이나 다른 세션의 challenge는 거부한다', async () => {
    const response = device.respond({ challenge: await challengeFor() })
    await challengeFor('delete b')
    expect(await verifyPasskey(session, 'delete b', response)).toBe(false)

    const elsewhere = { ...session, id: crypto.randomUUID() }
    await challengeFor(PURPOSE, elsewhere)
    expect(await verifyPasskey(elsewhere, PURPOSE, response)).toBe(false)
  })

  it('5분이 지난 challenge는 거부한다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const response = device.respond({ challenge: await challengeFor() })
    vi.setSystemTime(Date.now() + 5 * 60 * 1000)
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it.each([
    ['origin', { origin: 'https://evil.example' }],
    ['rpId', { rpId: 'evil.example' }],
  ])('다른 사이트에서 만든 응답은 거부한다(%s)', async (_, site) => {
    const response = device.respond({
      challenge: await challengeFor(),
      ...site,
    })
    expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
  })

  it('counter가 늘지 않은 응답(복제된 기기)은 거부한다', async () => {
    const first = device.respond({
      challenge: await challengeFor(),
      counter: 5,
    })
    expect(await verifyPasskey(session, PURPOSE, first)).toBe(true)
    const cloned = device.respond({
      challenge: await challengeFor(),
      counter: 5,
    })
    expect(await verifyPasskey(session, PURPOSE, cloned)).toBe(false)
  })

  it.each([undefined, null, 'text', {}, { id: 1 }])(
    '모양이 다른 응답은 오류 없이 거부한다: %j',
    async (response) => {
      await challengeFor()
      expect(await verifyPasskey(session, PURPOSE, response)).toBe(false)
    }
  )

  it('ID만 맞고 나머지가 빈 응답도 오류 없이 거부한다', async () => {
    await challengeFor()
    expect(await verifyPasskey(session, PURPOSE, { id: device.id })).toBe(false)
  })
})
