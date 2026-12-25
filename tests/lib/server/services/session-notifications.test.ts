import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findPart, findGeneration, findUser, sendEmails } = vi.hoisted(() => ({
  findPart: vi.fn(),
  findGeneration: vi.fn(),
  findUser: vi.fn(),
  sendEmails: vi.fn(),
}))
vi.mock('@/db', () => ({
  db: {
    query: {
      parts: { findFirst: findPart },
      generations: { findFirst: findGeneration },
      users: { findFirst: findUser },
    },
  },
}))
vi.mock('@/lib/server/email', () => ({ sendEmails }))

import {
  sendNewParticipantEmail,
  sendNewSessionEmails,
} from '@/lib/server/services/admin/sessions/notifications'

const session = {
  sessionId: 'session',
  partId: 1,
  participantId: ['registered'],
  name: 'Talk',
  locationKo: '서울',
  startAt: new Date('2026-10-10T10:00:00Z'),
  endAt: new Date('2026-10-10T11:00:00Z'),
  maxCapacity: 20,
}
// 확인된 주소 조건이 생기기 전에 만든 계정. 확인 표시가 비어 있어도 계속 받는다.
const OLD_ACCOUNT = new Date('2026-12-25T23:59:59Z')
const NEW_ACCOUNT = new Date('2026-12-26T00:00:00Z')
const membership = (
  userId: string,
  email: string,
  sessionNotiEmail = true,
  role = 'MEMBER',
  emailVerified = true,
  createdAt = NEW_ACCOUNT
) => ({
  userId,
  user: { email, sessionNotiEmail, role, emailVerified, createdAt },
})

beforeEach(() => {
  vi.clearAllMocks()
  findPart.mockResolvedValue({ name: 'Cloud', generationsId: 1 })
})

describe('new session notifications', () => {
  it('sends one notification per email, excluding participants and opt-outs', async () => {
    const member = membership('member', 'member@example.com')
    findGeneration.mockResolvedValue({
      name: '2026',
      parts: [
        {
          usersToParts: [
            member,
            membership('registered', 'registered@example.com'),
          ],
        },
        {
          usersToParts: [
            member,
            membership('opt-out', 'opt-out@example.com', false),
            membership('empty', ''),
            membership('other', 'other@example.com'),
          ],
        },
      ],
    })
    await sendNewSessionEmails(session)
    expect(sendEmails).toHaveBeenCalledWith([
      expect.objectContaining({ to: 'member@example.com' }),
      expect.objectContaining({ to: 'other@example.com' }),
    ])
  })

  it('does not invite people whose access was revoked', async () => {
    // 역할을 UNVERIFIED로 되돌려도 파트 소속 행은 남는다.
    findGeneration.mockResolvedValue({
      name: '2026',
      parts: [
        {
          usersToParts: [
            membership('revoked', 'revoked@example.com', true, 'UNVERIFIED'),
            membership('alumnus', 'alumnus@example.com', true, 'ALUMNUS'),
          ],
        },
      ],
    })
    await sendNewSessionEmails(session)
    expect(sendEmails).toHaveBeenCalledWith([
      expect.objectContaining({ to: 'alumnus@example.com' }),
    ])
  })

  // F63: 확인되지 않은 주소로는 세션 이름 같은 작성자가 고른 글을 보내지 않는다.
  it('skips addresses that were never verified, except on accounts older than the rule', async () => {
    findGeneration.mockResolvedValue({
      name: '2026',
      parts: [
        {
          usersToParts: [
            membership(
              'unverified',
              'outsider@example.com',
              true,
              'CORE',
              false
            ),
            membership(
              'old',
              'old@example.com',
              true,
              'MEMBER',
              false,
              OLD_ACCOUNT
            ),
            membership('verified', 'verified@example.com'),
          ],
        },
      ],
    })
    await sendNewSessionEmails(session)
    expect(sendEmails).toHaveBeenCalledWith([
      expect.objectContaining({ to: 'old@example.com' }),
      expect.objectContaining({ to: 'verified@example.com' }),
    ])
  })

  it('does not send notifications for a part without a generation', async () => {
    findPart.mockResolvedValue(undefined)
    await sendNewSessionEmails(session)
    expect(sendEmails).not.toHaveBeenCalled()
  })
})

describe('new participant notification', () => {
  const registration = {
    authorId: 'author',
    participantId: 'participant',
    session: {
      nameKo: '세션',
      locationKo: '서울',
      startAt: new Date('2026-10-10T10:00:00Z'),
      endAt: new Date('2026-10-10T11:00:00Z'),
      maxCapacity: 20,
      userToSession: [],
    },
  }
  const usersById = (
    author:
      | {
          email: string
          role: string
          emailVerified?: boolean
          createdAt?: Date
        }
      | undefined
  ) => {
    // 작성자를 먼저, 신청자를 그다음에 읽는다. 일찍 끝난 테스트가 남긴 값은 버린다.
    findUser
      .mockReset()
      .mockResolvedValueOnce(
        author && {
          emailVerified: true,
          createdAt: NEW_ACCOUNT,
          ...author,
        }
      )
      .mockResolvedValueOnce({ name: 'Participant' })
  }

  it('tells the author about a new participant', async () => {
    usersById({ email: 'author@example.com', role: 'CORE' })
    await sendNewParticipantEmail(registration)
    expect(sendEmails).toHaveBeenCalledWith([
      expect.objectContaining({ to: 'author@example.com' }),
    ])
  })

  it('does not mail an author whose access was revoked', async () => {
    usersById({ email: 'author@example.com', role: 'UNVERIFIED' })
    await sendNewParticipantEmail(registration)
    expect(sendEmails).not.toHaveBeenCalled()
  })

  it('does not mail an author whose address was never verified', async () => {
    usersById({
      email: 'outsider@example.com',
      role: 'CORE',
      emailVerified: false,
    })
    await sendNewParticipantEmail(registration)
    expect(sendEmails).not.toHaveBeenCalled()
  })

  it('still mails an unverified author whose account is older than the rule', async () => {
    usersById({
      email: 'author@example.com',
      role: 'CORE',
      emailVerified: false,
      createdAt: OLD_ACCOUNT,
    })
    await sendNewParticipantEmail(registration)
    expect(sendEmails).toHaveBeenCalledWith([
      expect.objectContaining({ to: 'author@example.com' }),
    ])
  })

  it('does not mail when the author is gone or has no address', async () => {
    usersById(undefined)
    await sendNewParticipantEmail(registration)
    usersById({ email: '', role: 'CORE' })
    await sendNewParticipantEmail(registration)
    expect(sendEmails).not.toHaveBeenCalled()
  })
})
