// @vitest-environment node
import { createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  getTestDb,
  interleave,
  rows,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'
import { totpFactors } from '@/db/schema/totp-factors'
import { createUser } from '@/tests/lib/server/second-factor/fixtures'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  beginTotpSetup,
  finishTotpSetup,
  removeTotp,
  verifyCode,
} from '@/lib/server/second-factor/totp'

const STEP = 30 * 1000
const MINUTE = 60 * 1000

beforeAll(async () => {
  await getTestDb()
}, 60_000)

let userId: string
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // 30초 칸의 가운데에서 시작해 한 칸 이동이 경계에 걸리지 않는다.
  vi.setSystemTime(Math.floor(Date.now() / STEP) * STEP + STEP / 2)
  userId = await createUser()
})
afterEach(() => vi.useRealTimers())

const wait = (ms: number) => vi.setSystemTime(Date.now() + ms)

/** 인증 앱이 하는 계산(RFC 6238). 구현과 같은 라이브러리를 쓰지 않고 따로 계산한다. */
function appCode(secret: string, steps = 0): string {
  const bits = [...secret]
    .map((char) =>
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
        .indexOf(char)
        .toString(2)
        .padStart(5, '0')
    )
    .join('')
  const key = Buffer.from(
    bits.match(/.{8}/g)!.map((byte) => Number.parseInt(byte, 2))
  )
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / STEP) + steps))
  const digest = createHmac('sha1', key).update(counter).digest()
  const offset = digest.at(-1)! & 15
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return value.toString().padStart(6, '0')
}

/** 지금과 앞뒤 칸의 코드가 아닌 여섯 자리. */
function wrongCode(secret: string): string {
  const valid = [-1, 0, 1].map((steps) => appCode(secret, steps))
  return ['000000', '111111', '222222', '333333'].find(
    (code) => !valid.includes(code)
  )!
}

/** 설정을 마치고, 등록에 쓴 코드의 칸을 지나 보낸다. */
async function setUp() {
  const { secret } = await beginTotpSetup(userId, 'user@example.com')
  const { recoveryCodes } = (await finishTotpSetup(userId, appCode(secret)))!
  wait(2 * STEP)
  return { secret, recoveryCodes }
}

const factor = async () =>
  (await rows('select * from totp_factor where userId = ?', userId))[0]

describe('설정', () => {
  it('인증 앱이 읽는 주소와 직접 입력할 키를 준다', async () => {
    const { secret, uri } = await beginTotpSetup(userId, 'user@example.com')
    expect(secret).toMatch(/^[A-Z2-7]{32}$/)
    // Key URI Format은 RFC 3986 인코딩이라 `+`를 빈칸으로 읽지 않는 앱이 있다.
    expect(uri).not.toContain('+')
    const url = new URL(uri)
    expect(`${url.protocol}//${url.host}`).toBe('otpauth://totp')
    expect(decodeURIComponent(url.pathname)).toBe(
      '/GDGoC Yonsei:user@example.com'
    )
    expect(Object.fromEntries(url.searchParams)).toEqual({
      secret,
      issuer: 'GDGoC Yonsei',
      digits: '6',
      period: '30',
    })
  })

  it('첫 코드를 확인하기 전에는 코드로 확인할 수 없다', async () => {
    const { secret } = await beginTotpSetup(userId, 'user@example.com')
    expect(await verifyCode(userId, appCode(secret))).toBe('wrong')
  })

  it('틀린 코드로는 켜지지 않는다', async () => {
    const { secret } = await beginTotpSetup(userId, 'user@example.com')
    expect(await finishTotpSetup(userId, wrongCode(secret))).toBeNull()
    expect(await factor()).toBeUndefined()
    expect(await finishTotpSetup(userId, appCode(secret))).not.toBeNull()
  })

  it('설정을 시작하지 않았거나 이미 마쳤으면 마칠 수 없다', async () => {
    expect(await finishTotpSetup(userId, '123456')).toBeNull()
    const { secret } = await setUp()
    expect(await finishTotpSetup(userId, appCode(secret))).toBeNull()
  })

  it('마치기 전에 다시 시작하면 앞의 비밀키는 쓸 수 없다', async () => {
    const first = await beginTotpSetup(userId, 'user@example.com')
    const second = await beginTotpSetup(userId, 'user@example.com')
    expect(await finishTotpSetup(userId, appCode(first.secret))).toBeNull()
    expect(await finishTotpSetup(userId, appCode(second.secret))).not.toBeNull()
  })

  it('시작한 지 10분이 지나면 마칠 수 없다', async () => {
    const { secret } = await beginTotpSetup(userId, 'user@example.com')
    wait(10 * MINUTE)
    expect(await finishTotpSetup(userId, appCode(secret))).toBeNull()
    expect(await factor()).toBeUndefined()
  })

  it('확인하는 사이 다른 요청이 설정을 마치면 그쪽의 복구 코드만 준다', async () => {
    const { secret } = await beginTotpSetup(userId, 'user@example.com')
    const code = appCode(secret)
    let other: Awaited<ReturnType<typeof finishTotpSetup>> = null
    interleave(/insert into "totp_factor"/, async () => {
      other = await finishTotpSetup(userId, code)
    })
    expect(await finishTotpSetup(userId, code)).toBeNull()
    expect(takePendingInterleave()).toBe(false)
    expect(await verifyCode(userId, other!.recoveryCodes[0]!)).toBe('ok')
  })

  it('비밀키와 복구 코드의 원문을 DB에 남기지 않는다', async () => {
    const { secret, recoveryCodes } = await setUp()
    const stored = JSON.stringify(await factor())
    expect(recoveryCodes).toHaveLength(10)
    expect(new Set(recoveryCodes).size).toBe(10)
    for (const code of recoveryCodes) {
      expect(code).toMatch(/^[a-z2-7]{4}(-[a-z2-7]{4}){3}$/)
      expect(stored).not.toContain(code)
      expect(stored).not.toContain(code.replaceAll('-', ''))
    }
    expect(stored).not.toContain(secret)
  })

  it('설정 중인 비밀키도 원문으로 남기지 않는다', async () => {
    const { secret } = await beginTotpSetup(userId, 'user@example.com')
    const [pending] = await rows<{ token: string }>(
      'select token from verificationToken where id = ?',
      `second-factor:totp-setup:${userId}`
    )
    expect(pending!.token).not.toContain(secret)
  })

  it('해제하면 코드와 복구 코드를 모두 쓸 수 없다', async () => {
    const { secret, recoveryCodes } = await setUp()
    await removeTotp(userId)
    expect(await verifyCode(userId, appCode(secret))).toBe('wrong')
    expect(await verifyCode(userId, recoveryCodes[0]!)).toBe('wrong')
    expect(await factor()).toBeUndefined()
  })
})

describe('다시 등록', () => {
  it('시작만 하면 쓰던 코드와 복구 코드가 계속 통한다', async () => {
    const { secret, recoveryCodes } = await setUp()
    const next = await beginTotpSetup(userId, 'user@example.com')
    expect(await verifyCode(userId, appCode(next.secret))).toBe('wrong')
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
    expect(await verifyCode(userId, recoveryCodes[0]!)).toBe('ok')
  })

  it('마치면 새것만 통하고 옛 비밀키와 옛 복구 코드는 거부한다', async () => {
    const old = await setUp()
    const next = await setUp()
    expect(await verifyCode(userId, appCode(old.secret))).toBe('wrong')
    expect(await verifyCode(userId, old.recoveryCodes[0]!)).toBe('wrong')
    expect(await verifyCode(userId, appCode(next.secret))).toBe('ok')
    expect(await verifyCode(userId, next.recoveryCodes[0]!)).toBe('ok')
  })

  it('마치면 앞의 실패 횟수와 잠금을 지운다', async () => {
    const old = await setUp()
    for (let i = 0; i < 10; i++) {
      await verifyCode(userId, wrongCode(old.secret))
    }
    expect(await verifyCode(userId, appCode(old.secret))).toBe('locked')
    const next = await setUp()
    expect(await factor()).toMatchObject({ failedCount: 0, lockedUntil: null })
    expect(await verifyCode(userId, appCode(next.secret))).toBe('ok')
  })
})

describe('인증 앱 코드', () => {
  it.each([-1, 0, 1])('%i칸 떨어진 코드를 받는다', async (steps) => {
    const { secret } = await setUp()
    expect(await verifyCode(userId, appCode(secret, steps))).toBe('ok')
  })

  it.each([-2, 2])('%i칸 떨어진 코드는 거부한다', async (steps) => {
    const { secret } = await setUp()
    expect(await verifyCode(userId, appCode(secret, steps))).toBe('wrong')
  })

  it('앱이 보여 주는 대로 빈칸을 넣어도 받는다', async () => {
    const { secret } = await setUp()
    const code = appCode(secret)
    expect(
      await verifyCode(userId, `${code.slice(0, 3)} ${code.slice(3)}`)
    ).toBe('ok')
  })

  it('등록에 쓴 코드도 다시 받지 않는다', async () => {
    const { secret } = await beginTotpSetup(userId, 'user@example.com')
    await finishTotpSetup(userId, appCode(secret))
    expect(await verifyCode(userId, appCode(secret))).toBe('used')
  })

  it('쓴 코드와 그 앞 칸의 코드는 used이고, 다음 코드는 받는다', async () => {
    const { secret } = await setUp()
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
    expect(await verifyCode(userId, appCode(secret))).toBe('used')
    expect(await verifyCode(userId, appCode(secret, -1))).toBe('used')
    wait(STEP)
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
  })

  it('비교하는 사이 다른 요청이 같은 코드를 쓰면 used다', async () => {
    const { secret } = await setUp()
    const code = appCode(secret)
    let other: string | undefined
    interleave(/update "totp_factor" set .*"lastStep" = /, async () => {
      other = await verifyCode(userId, code)
    })
    expect(await verifyCode(userId, code)).toBe('used')
    expect(takePendingInterleave()).toBe(false)
    expect(other).toBe('ok')
  })

  it('다른 사람의 코드는 거부한다', async () => {
    const { secret } = await setUp()
    userId = await createUser()
    await setUp()
    expect(await verifyCode(userId, appCode(secret))).toBe('wrong')
  })
})

describe('시도 제한', () => {
  async function failTimes(secret: string, times: number) {
    for (let i = 0; i < times; i++) {
      expect(await verifyCode(userId, wrongCode(secret))).toBe('wrong')
    }
  }

  it('10번 이어서 틀리면 맞는 코드도 15분 동안 막는다', async () => {
    const { secret } = await setUp()
    await failTimes(secret, 10)
    expect(await verifyCode(userId, appCode(secret))).toBe('locked')

    wait(15 * MINUTE - 1)
    expect(await verifyCode(userId, appCode(secret))).toBe('locked')
    wait(1)
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
  })

  it('풀린 뒤 다시 10번 틀리면 두 배로 막는다', async () => {
    const { secret } = await setUp()
    for (const minutes of [15, 30, 60]) {
      await failTimes(secret, 10)
      wait(minutes * MINUTE - 1)
      expect(await verifyCode(userId, appCode(secret))).toBe('locked')
      wait(1)
    }
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
    // 본인이 확인하면 처음 길이로 돌아온다.
    await failTimes(secret, 10)
    wait(15 * MINUTE)
    expect(await verifyCode(userId, wrongCode(secret))).toBe('wrong')
  })

  it.each([79, 9_999])(
    '%i번 틀린 뒤에도 하루 넘게 막지는 않는다',
    async (failed) => {
      const { secret } = await setUp()
      const { db } = await getTestDb()
      await db
        .update(totpFactors)
        .set({ failedCount: failed })
        .where(eq(totpFactors.userId, userId))
      await failTimes(secret, 1)
      wait(24 * 60 * MINUTE - 1)
      expect(await verifyCode(userId, appCode(secret))).toBe('locked')
      wait(1)
      expect(await verifyCode(userId, appCode(secret))).toBe('ok')
    }
  )

  it('막힌 동안에도 복구 코드는 받고 잠금을 푼다', async () => {
    const { secret, recoveryCodes } = await setUp()
    await failTimes(secret, 10)
    expect(await verifyCode(userId, 'aaaa-bbbb-cccc-dddd')).toBe('wrong')
    expect(await verifyCode(userId, recoveryCodes[0]!)).toBe('ok')
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
  })

  it('맞는 코드를 넣으면 횟수를 처음부터 센다', async () => {
    const { secret, recoveryCodes } = await setUp()
    await failTimes(secret, 9)
    expect(await verifyCode(userId, appCode(secret))).toBe('ok')
    await failTimes(secret, 9)
    expect(await verifyCode(userId, recoveryCodes[0]!)).toBe('ok')
    await failTimes(secret, 9)
  })

  it('한꺼번에 보내도 10번까지만 비교한다', async () => {
    const { secret } = await setUp()
    const code = wrongCode(secret)
    const results = await Promise.all(
      Array.from({ length: 15 }, () => verifyCode(userId, code))
    )
    expect(results.filter((result) => result === 'wrong')).toHaveLength(10)
    expect(results.filter((result) => result === 'locked')).toHaveLength(5)
  })
})

describe('복구 코드', () => {
  it('하나를 한 번만 쓰고 나머지는 남는다', async () => {
    const { recoveryCodes } = await setUp()
    expect(await verifyCode(userId, recoveryCodes[0]!)).toBe('ok')
    expect(await verifyCode(userId, recoveryCodes[0]!)).toBe('wrong')
    for (const code of recoveryCodes.slice(1)) {
      expect(await verifyCode(userId, code)).toBe('ok')
    }
    expect((await factor())!.recoveryCodes).toBe('[]')
  })

  it('동시에 써도 하나만 받는다', async () => {
    const { recoveryCodes } = await setUp()
    const results = await Promise.all(
      Array.from({ length: 5 }, () => verifyCode(userId, recoveryCodes[0]!))
    )
    expect(results.filter((result) => result === 'ok')).toHaveLength(1)
  })

  it('대문자나 하이픈 없이 옮겨 적어도 받는다', async () => {
    const { recoveryCodes } = await setUp()
    const typed = recoveryCodes[0]!.replaceAll('-', '').toUpperCase()
    expect(await verifyCode(userId, typed)).toBe('ok')
  })
})
