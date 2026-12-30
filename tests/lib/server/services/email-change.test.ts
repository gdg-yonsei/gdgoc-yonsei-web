// @vitest-environment node
/** 이메일 변경 확인 흐름을 메모리 D1에서 실제 유일 제약·트랜잭션과 함께 확인한다. */
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { storedRole, users, type Role } from '@/db/schema/users'
import { verification } from '@/db/schema/verification-tokens'
import {
  getTestDb,
  interleave,
  queryLog,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

const { afterTasks, sendEmails, getAuthSession, invalidateMemberPublicCache } =
  vi.hoisted(() => ({
    afterTasks: [] as (() => Promise<void>)[],
    sendEmails: vi.fn(async (messages: unknown[]) => void messages),
    getAuthSession: vi.fn(),
    invalidateMemberPublicCache: vi.fn(),
  }))

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
vi.mock('@/auth', () => ({ getAuthSession }))
// 응답 뒤 작업은 모아 두었다가 테스트가 직접 실행한다. 요청 중에 한 일과 구분하기 위해서다.
vi.mock('@/lib/server/after-response', () => ({
  runAfterResponse: (_scope: string, task: () => Promise<void>) => {
    afterTasks.push(task)
  },
}))
vi.mock('@/lib/server/email', () => ({ sendEmails }))
// 템플릿 대신 넘겨받은 값을 그대로 돌려줘, 메일에 실린 링크를 읽는다.
vi.mock('@/emails/email-change', () => ({
  default: (props: { confirmUrl: string }) => props,
}))
vi.mock('@/emails/email-changed', () => ({
  default: (props: { maskedNewEmail: string }) => props,
}))
vi.mock('@/lib/server/cache', () => ({ invalidateMemberPublicCache }))
vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNamesForUserId: vi.fn(async () => ['25-26']),
}))
vi.mock('@/lib/server/services/admin/images/verify', () => ({
  verifyUploadedImages: vi.fn(async () => ({ ok: true, data: new Map() })),
}))
vi.mock('@/lib/admin-i18n/server', async () => ({
  ...(await vi.importActual<typeof import('@/lib/admin-i18n')>(
    '@/lib/admin-i18n'
  )),
  getAdminLocale: vi.fn(async () => 'en'),
}))
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (href: string) => {
    throw new Error(`REDIRECT ${href}`)
  },
}))

import {
  confirmEmailChange,
  getPendingEmailChange,
} from '@/lib/server/services/admin/email-change'
import { deleteMember, updateMember } from '@/lib/server/services/admin/members'
import { updateMyProfile } from '@/lib/server/services/admin/profile'
import type { Actor } from '@/lib/server/services/admin/types'

beforeAll(async () => {
  await getTestDb()
}, 60_000)

beforeEach(() => {
  vi.clearAllMocks()
  afterTasks.length = 0
})

const web = (userId: string, role: Role): Actor => ({
  userId,
  role,
  scopes: 'session',
  via: 'web',
})

async function createUser(role: Role = 'MEMBER') {
  const { db } = await getTestDb()
  const email = `${crypto.randomUUID()}@example.com`
  const [user] = await db
    .insert(users)
    .values({
      name: 'Before',
      email,
      ...storedRole(role),
      emailVerified: false,
    })
    .returning({ id: users.id })
  return { id: user!.id, email, actor: web(user!.id, role) }
}

const freeAddress = () => `${crypto.randomUUID()}@free.example`

const profile = (email: string) => ({
  name: 'After',
  firstName: 'A',
  firstNameKo: '에이',
  lastName: 'B',
  lastNameKo: '비',
  email,
  githubId: null,
  instagramId: null,
  linkedInId: null,
  major: null,
  studentId: '',
  telephone: null,
  role: null,
  isForeigner: false,
  profileImage: null,
})

async function storedUser(id: string) {
  const { db } = await getTestDb()
  const [row] = await db
    .select({
      name: users.name,
      email: users.email,
      emailVerified: users.emailVerified,
    })
    .from(users)
    .where(eq(users.id, id))
  return row!
}

async function pendingRows(userId: string) {
  const { db } = await getTestDb()
  return db
    .select()
    .from(verification)
    .where(eq(verification.identifier, `email-change:${userId}`))
}

/** 방금 로그인한 세션에서 확인 버튼을 누른다. */
function confirm(actor: Actor, token: unknown, signedInAt = new Date()) {
  return confirmEmailChange(actor, token, signedInAt)
}

async function runAfterTasks() {
  for (const task of afterTasks.splice(0)) await task()
}

/** 프로필 폼에서 새 주소를 요청하고, 응답 뒤 작업까지 돌린 다음 메일에 실린 토큰을 돌려준다. */
async function requestChange(
  user: Awaited<ReturnType<typeof createUser>>,
  email: string
) {
  sendEmails.mockClear()
  const result = await updateMyProfile(user.actor, profile(email), {
    renderedEmail: user.email,
  })
  await runAfterTasks()
  const message = sendEmails.mock.calls[0]?.[0]?.[0] as
    { to: string; react: { confirmUrl: string } } | undefined
  return {
    result,
    to: message?.to,
    token: message
      ? (new URL(message.react.confirmUrl).searchParams.get('token') ?? '')
      : '',
  }
}

describe('requesting an email change', () => {
  it('does not change the sign-in email until it is confirmed, but saves the other fields', async () => {
    const user = await createUser()
    const address = freeAddress()

    const { result, to, token } = await requestChange(user, address)

    expect(result).toEqual({ ok: true, data: { id: user.id } })
    expect(await storedUser(user.id)).toEqual({
      name: 'After',
      email: user.email,
      emailVerified: false,
    })
    expect(to).toBe(address)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    await expect(getPendingEmailChange(user.id)).resolves.toBe(address)
  })

  it('stores only a hash of the token, for one hour', async () => {
    const user = await createUser()
    const before = Date.now()
    const { token } = await requestChange(user, freeAddress())

    const [row] = await pendingRows(user.id)
    expect(row!.value).not.toContain(token)
    const lifetime = row!.expiresAt.getTime() - before
    expect(lifetime).toBeGreaterThan(59 * 60_000)
    expect(lifetime).toBeLessThanOrEqual(60 * 60_000 + 5_000)
  })

  // F52, F70: 응답·DB 흔적·요청 중 실행한 SQL이 같아야 주소가 가입돼 있는지 알 수 없다.
  it('answers the same way whether or not the address already has an account', async () => {
    const [first, second, existing] = await Promise.all([
      createUser(),
      createUser(),
      createUser('UNVERIFIED'),
    ])

    queryLog.length = 0
    const taken = await updateMyProfile(
      first.actor,
      // 저장된 주소와 대소문자만 다른 표기도 같은 계정이다.
      profile(existing.email.toUpperCase()),
      { renderedEmail: first.email }
    )
    const takenQueries = queryLog.splice(0)
    const free = await updateMyProfile(second.actor, profile(freeAddress()), {
      renderedEmail: second.email,
    })
    const freeQueries = queryLog.splice(0)

    expect(taken).toEqual({ ok: true, data: { id: first.id } })
    expect(free).toEqual({ ok: true, data: { id: second.id } })
    expect(takenQueries).toEqual(freeQueries)
    expect(sendEmails).not.toHaveBeenCalled()

    const [takenRows, freeRows] = await Promise.all([
      pendingRows(first.id),
      pendingRows(second.id),
    ])
    expect(takenRows).toHaveLength(1)
    expect(freeRows).toHaveLength(1)
    const shape = (value: string) =>
      Object.entries(JSON.parse(value) as Record<string, string>).map(
        ([key, text]) => [key, key === 'email' ? '' : text.length]
      )
    expect(shape(takenRows[0]!.value)).toEqual(shape(freeRows[0]!.value))
    expect(await storedUser(first.id)).toMatchObject({ email: first.email })

    // 응답 뒤: 이미 쓰는 주소에는 메일을 보내지 않는다.
    await runAfterTasks()
    expect(sendEmails).toHaveBeenCalledTimes(1)
    expect(sendEmails.mock.calls[0]![0]).toHaveLength(1)
    expect((sendEmails.mock.calls[0]![0] as { to: string }[])[0]!.to).toMatch(
      /@free\.example$/
    )
  })

  it('keeps one pending change per user, and the newer request replaces the older', async () => {
    const user = await createUser()
    const older = await requestChange(user, freeAddress())
    const newerAddress = freeAddress()
    const newer = await requestChange(user, newerAddress)

    expect(await pendingRows(user.id)).toHaveLength(1)
    await expect(confirm(user.actor, older.token)).resolves.toMatchObject({
      ok: false,
    })
    await expect(confirm(user.actor, newer.token)).resolves.toMatchObject({
      ok: true,
    })
    expect(await storedUser(user.id)).toMatchObject({ email: newerAddress })
  })

  it('goes through confirmation when a member edits their own record on the members page', async () => {
    const user = await createUser('CORE')
    const address = freeAddress()

    const result = await updateMember(user.actor, user.id, profile(address), {
      renderedEmail: user.email,
    })

    expect(result).toEqual({
      ok: true,
      data: { id: user.id, emailChangePending: true },
    })
    expect(await storedUser(user.id)).toMatchObject({ email: user.email })
    await expect(getPendingEmailChange(user.id)).resolves.toBe(address)
  })

  it('allows five requests a day, and the refusal does not depend on the address', async () => {
    const [user, existing] = await Promise.all([createUser(), createUser()])
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await updateMyProfile(user.actor, profile(freeAddress()), {
        renderedEmail: user.email,
      })
      expect(result.ok).toBe(true)
    }
    const { db } = await getTestDb()
    await db.update(users).set({ name: 'Before' }).where(eq(users.id, user.id))
    const [pendingBefore] = await pendingRows(user.id)

    const free = await updateMyProfile(user.actor, profile(freeAddress()), {
      renderedEmail: user.email,
    })
    const taken = await updateMyProfile(user.actor, profile(existing.email), {
      renderedEmail: user.email,
    })

    expect(free).toMatchObject({ ok: false, code: 'RATE_LIMITED' })
    expect(taken).toEqual(free)
    // 거절된 요청은 아무것도 저장하지 않는다.
    expect(await storedUser(user.id)).toMatchObject({ name: 'Before' })
    expect((await pendingRows(user.id))[0]).toEqual(pendingBefore)

    // 주소를 바꾸지 않는 저장은 한도와 무관하다.
    await expect(
      updateMyProfile(user.actor, profile(user.email), {
        renderedEmail: user.email,
      })
    ).resolves.toMatchObject({ ok: true })
  })

  it('applies a change made by a LEAD at once, without a confirmation mail', async () => {
    const [lead, member] = await Promise.all([createUser('LEAD'), createUser()])
    const ownAddress = freeAddress()
    const memberAddress = freeAddress()

    await expect(
      updateMyProfile(lead.actor, profile(ownAddress), {
        renderedEmail: lead.email,
      })
    ).resolves.toEqual({ ok: true, data: { id: lead.id } })
    await expect(
      updateMember(lead.actor, member.id, profile(memberAddress), {
        renderedEmail: member.email,
      })
    ).resolves.toEqual({ ok: true, data: { id: member.id } })
    await runAfterTasks()

    expect(await storedUser(lead.id)).toMatchObject({
      email: ownAddress,
      emailVerified: true,
    })
    expect(await storedUser(member.id)).toMatchObject({
      email: memberAddress,
      emailVerified: true,
    })
    expect(sendEmails).not.toHaveBeenCalled()
    expect(await pendingRows(lead.id)).toHaveLength(0)
    expect(await pendingRows(member.id)).toHaveLength(0)
  })
})

describe('confirming an email change', () => {
  it('sets the new address as verified, removes the pending row and refreshes the public member cache', async () => {
    const user = await createUser()
    const address = freeAddress()
    const { token } = await requestChange(user, address)

    await expect(confirm(user.actor, token)).resolves.toEqual({
      ok: true,
      data: { id: user.id },
    })

    expect(await storedUser(user.id)).toMatchObject({
      email: address,
      emailVerified: true,
    })
    expect(await pendingRows(user.id)).toHaveLength(0)
    expect(invalidateMemberPublicCache).toHaveBeenCalledWith({
      memberId: user.id,
      generationNames: ['25-26'],
    })
  })

  // 확인된 주소에는 소셜 계정이 자동으로 연결된다. 세션을 훔친 사람이 주소를 바꾸면 주인이 알 수 있어야 한다.
  it('tells the old address about the change after the response, with the new address masked', async () => {
    const user = await createUser()
    const address = `new.owner-${crypto.randomUUID()}@free.example`
    const { token } = await requestChange(user, address)
    sendEmails.mockClear()

    await confirm(user.actor, token)
    // 응답 전에는 보내지 않는다.
    expect(sendEmails).not.toHaveBeenCalled()
    await runAfterTasks()

    expect(sendEmails).toHaveBeenCalledTimes(1)
    const [message] = sendEmails.mock.calls[0]![0] as {
      to: string
      subject: string
      react: { maskedNewEmail: string }
    }[]
    expect(message!.to).toBe(user.email)
    expect(message!.react).toEqual({ maskedNewEmail: 'n***@f***' })
    expect(JSON.stringify(message)).not.toContain(address)
  })

  it('keeps the change when the notice to the old address cannot be sent', async () => {
    const user = await createUser()
    const address = freeAddress()
    const { token } = await requestChange(user, address)
    sendEmails.mockRejectedValueOnce(new Error('mail down'))

    await expect(confirm(user.actor, token)).resolves.toMatchObject({
      ok: true,
    })
    // 실제로는 runAfterResponse가 이 실패를 로그로만 남긴다.
    await expect(runAfterTasks()).rejects.toThrow('mail down')

    expect(await storedUser(user.id)).toMatchObject({
      email: address,
      emailVerified: true,
    })
  })

  it('does not send the notice when the change is refused', async () => {
    const user = await createUser()
    await requestChange(user, freeAddress())
    sendEmails.mockClear()

    await confirm(user.actor, 'A'.repeat(43))
    await runAfterTasks()

    expect(sendEmails).not.toHaveBeenCalled()
  })

  // 확인된 주소에는 소셜 계정이 자동으로 연결된다. 며칠 된 세션을 훔친 사람이 계정을 차지하지 못하게 한다.
  it('needs a sign-in from the last day', async () => {
    const user = await createUser()
    const { token } = await requestChange(user, freeAddress())
    const hours = (count: number) =>
      new Date(Date.now() - count * 60 * 60 * 1000)

    await expect(confirm(user.actor, token, hours(25))).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(await storedUser(user.id)).toMatchObject({ email: user.email })
    await expect(confirm(user.actor, token, hours(23))).resolves.toMatchObject({
      ok: true,
    })
  })

  it('no longer works after a LEAD set another address', async () => {
    const lead = await createUser('LEAD')
    const user = await createUser()
    const { token } = await requestChange(user, freeAddress())
    const recovered = freeAddress()
    await expect(
      updateMember(lead.actor, user.id, profile(recovered), {
        renderedEmail: user.email,
      })
    ).resolves.toMatchObject({ ok: true })

    await expect(confirm(user.actor, token)).resolves.toMatchObject({
      ok: false,
    })
    expect(await storedUser(user.id)).toMatchObject({ email: recovered })
  })

  it('leaves no pending address behind when the account is deleted', async () => {
    const lead = await createUser('LEAD')
    const user = await createUser()
    await requestChange(user, freeAddress())
    await expect(deleteMember(lead.actor, user.id)).resolves.toMatchObject({
      ok: true,
    })
    expect(await pendingRows(user.id)).toHaveLength(0)
  })

  it('cannot be used twice', async () => {
    const user = await createUser()
    const { token } = await requestChange(user, freeAddress())
    await confirm(user.actor, token)
    const { db } = await getTestDb()
    await db
      .update(users)
      .set({ email: user.email })
      .where(eq(users.id, user.id))

    await expect(confirm(user.actor, token)).resolves.toMatchObject({
      ok: false,
    })
    expect(await storedUser(user.id)).toMatchObject({ email: user.email })
  })

  it.each([
    'replaced by a newer request',
    'made void by another address change',
  ])(
    'does not apply an address that is %s just before it is written',
    async (change) => {
      const user = await createUser()
      const { token } = await requestChange(user, freeAddress())
      const { db } = await getTestDb()
      const recovered = freeAddress()
      const newer = change.startsWith('replaced')
      interleave(/update "user"/, () =>
        newer
          ? db
              .update(verification)
              .set({ value: 'a newer request' })
              .where(eq(verification.identifier, `email-change:${user.id}`))
          : db
              .update(users)
              .set({ email: recovered })
              .where(eq(users.id, user.id))
      )

      await expect(confirm(user.actor, token)).resolves.toMatchObject({
        ok: false,
      })
      expect(takePendingInterleave()).toBe(false)
      expect(await storedUser(user.id)).toMatchObject({
        email: newer ? user.email : recovered,
      })
    }
  )

  it('is applied once when the link is confirmed twice at once', async () => {
    const user = await createUser()
    const address = freeAddress()
    const { token } = await requestChange(user, address)

    const results = await Promise.all([
      confirm(user.actor, token),
      confirm(user.actor, token),
    ])

    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(await storedUser(user.id)).toMatchObject({ email: address })
  })

  it('refuses another user, a wrong token, an expired token and an MCP caller with one and the same answer', async () => {
    const [user, other] = await Promise.all([createUser(), createUser()])
    const { token } = await requestChange(user, freeAddress())
    const wrongToken = `${token.startsWith('A') ? 'B' : 'A'}${token.slice(1)}`

    const byOther = await confirm(other.actor, token)
    const wrong = await confirm(user.actor, wrongToken)
    const malformed = await confirm(user.actor, undefined)
    const viaMcp = await confirm(
      { ...user.actor, scopes: ['gyms:read', 'gyms:write'], via: 'mcp' },
      token
    )

    const { db } = await getTestDb()
    await db
      .update(verification)
      .set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(verification.identifier, `email-change:${user.id}`))
    const expired = await confirm(user.actor, token)

    expect(byOther).toMatchObject({ ok: false, code: 'VALIDATION' })
    for (const result of [wrong, malformed, viaMcp, expired]) {
      expect(result).toEqual(byOther)
    }
    expect(await storedUser(user.id)).toMatchObject({ email: user.email })
    expect(await storedUser(other.id)).toMatchObject({ email: other.email })
    await expect(getPendingEmailChange(user.id)).resolves.toBeNull()
  })

  it('gives the same answer when another account took the address in the meantime', async () => {
    const user = await createUser()
    const address = freeAddress()
    const { token } = await requestChange(user, address)
    const { db } = await getTestDb()
    await db
      .insert(users)
      .values({ name: 'Newcomer', email: address, role: 'UNVERIFIED' })

    const taken = await confirm(user.actor, token)
    const wrong = await confirm(user.actor, 'A'.repeat(43))

    expect(taken).toMatchObject({ ok: false })
    expect(taken).toEqual(wrong)
    expect(await storedUser(user.id)).toMatchObject({
      email: user.email,
      emailVerified: false,
    })
  })

  // 메일 보안 장비는 링크를 미리 연다. 화면을 여는 것만으로는 아무것도 바뀌지 않아야 한다.
  it('does nothing when the confirmation page is only opened', async () => {
    const user = await createUser()
    const address = freeAddress()
    const { token } = await requestChange(user, address)
    const { default: EmailChangePage } =
      await import('@/app/(admin)/auth/email-change/page')
    getAuthSession.mockResolvedValue({
      user: { id: user.id },
      session: { createdAt: new Date() },
    })

    await EmailChangePage({
      params: Promise.resolve({}),
      searchParams: Promise.resolve({ token }),
    })

    expect(await storedUser(user.id)).toMatchObject({ email: user.email })
    await expect(getPendingEmailChange(user.id)).resolves.toBe(address)
  })

  it('sends a signed-out visitor to sign in and back to the same page', async () => {
    const { default: EmailChangePage } =
      await import('@/app/(admin)/auth/email-change/page')
    const { emailChangeReturnPath } =
      await import('@/lib/server/services/admin/email-change')
    const token = 'A'.repeat(43)
    getAuthSession.mockResolvedValue(null)

    await expect(
      EmailChangePage({
        params: Promise.resolve({}),
        searchParams: Promise.resolve({ token }),
      })
    ).rejects.toThrow(`REDIRECT /auth/sign-in?email_change=${token}`)
    expect(emailChangeReturnPath({ email_change: token })).toBe(
      `/auth/email-change?token=${token}`
    )
    // 로그인 뒤 갈 곳은 이 화면뿐이다. 다른 주소를 실어 보낼 수 없다.
    expect(emailChangeReturnPath({ email_change: '//evil.example' })).toBeNull()
    expect(emailChangeReturnPath({})).toBeNull()
  })
})
