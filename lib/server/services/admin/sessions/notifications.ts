// 알림 메일은 생성·신청 서비스가 runAfterResponse로 응답 뒤에 보낸다.
import 'server-only'

import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { users } from '@/db/schema/users'
import { sendEmails } from '@/lib/server/email'
import { roleAllows } from '@/lib/server/services/admin/authorize'
import type { Role } from '@/lib/server/services/admin/types'

// 접근을 거둔 사람(역할 UNVERIFIED)도 파트 소속과 작성자 표시는 남는다. 세션을 볼 수 없는 사람에게
// 세션 정보나 신청자 이름을 메일로 보내지 않도록, 보내기 전에 현재 역할을 확인한다.
function maySeeSessions(user: { id: string; role: Role }): boolean {
  return roleAllows({ userId: user.id, role: user.role }, 'get', 'sessionsPage')
}

// 세션 이름·장소처럼 작성자가 고른 글이 실리므로, 주인이 확인한 주소에만 보낸다. 프로필에서 바꾼 주소는
// 확인 메일을 거쳐야 저장되니, 확인 안 된 주소는 제공자가 확인하지 않은 신규 가입에서만 생긴다.
// 이 조건 전에 만든 계정은 확인 표시가 비어 있을 수 있어(Auth.js 시절 가입) 계속 보낸다.
const VERIFIED_EMAIL_REQUIRED_SINCE = new Date('2026-12-26T00:00:00Z')

function mayReceiveMail(user: {
  emailVerified: boolean
  createdAt: Date
}): boolean {
  return user.emailVerified || user.createdAt < VERIFIED_EMAIL_REQUIRED_SINCE
}

/** 새 세션이 열렸음을 같은 기수의 수신 동의 멤버에게 알린다(이미 참가자로 지정된 사람 제외). */
export async function sendNewSessionEmails({
  sessionId,
  partId,
  participantId,
  name,
  locationKo,
  startAt,
  endAt,
  maxCapacity,
}: {
  sessionId: string
  partId: number
  participantId: string[]
  name: string
  locationKo: string
  startAt: Date
  endAt: Date
  maxCapacity: number
}) {
  const partGeneration = await db.query.parts.findFirst({
    where: eq(parts.id, partId),
    columns: { name: true, generationsId: true },
  })

  if (!partGeneration?.generationsId) {
    return
  }

  const generationUsers = await db.query.generations.findFirst({
    where: eq(generations.id, partGeneration.generationsId),
    columns: { name: true },
    with: {
      parts: {
        columns: {},
        with: {
          usersToParts: {
            columns: { userId: true },
            with: {
              user: {
                columns: {
                  email: true,
                  emailVerified: true,
                  createdAt: true,
                  sessionNotiEmail: true,
                  role: true,
                },
              },
            },
          },
        },
      },
    },
  })

  const participantIds = new Set(participantId)
  const recipientEmails = new Set<string>()
  for (const part of generationUsers?.parts ?? []) {
    for (const { userId, user } of part.usersToParts) {
      if (
        !participantIds.has(userId) &&
        user.email &&
        user.sessionNotiEmail &&
        mayReceiveMail(user) &&
        maySeeSessions({ id: userId, role: user.role })
      ) {
        recipientEmails.add(user.email)
      }
    }
  }

  const [{ default: NewSession }, { getSiteEnv }] = await Promise.all([
    import('@/emails/new-session'),
    import('@/lib/server/env'),
  ])
  const siteEnv = getSiteEnv()

  await sendEmails(
    [...recipientEmails].map((email) => ({
      to: email,
      subject: `[GDGoC Yonsei] ${name} 세션 참가 신청`,
      react: NewSession({
        session: {
          name,
          location: locationKo,
          startAt: startAt.toISOString(),
          endAt: endAt.toISOString(),
          leftCapacity: maxCapacity - participantId.length,
        },
        part: partGeneration.name,
        generation: generationUsers?.name || '',
        registerUrl: `${siteEnv.NEXT_PUBLIC_SITE_URL}/admin/sessions/${sessionId}/register`,
      }),
    }))
  )
}

// 신청 직전 세션을 받으므로 남은 자리는 이번 신청자를 빼고 계산한다.
// 작성자의 주소와 역할은 여기서(응답 뒤, 보내기 직전에) 읽어 그사이 접근을 거둔 작성자에게 보내지 않는다.
export async function sendNewParticipantEmail({
  authorId,
  participantId,
  session,
}: {
  authorId: string
  participantId: string
  session: {
    nameKo: string
    locationKo: string | null
    startAt: Date | null
    endAt: Date | null
    maxCapacity: number | null
    userToSession: readonly unknown[]
  }
}) {
  const author = await db.query.users.findFirst({
    where: eq(users.id, authorId),
    columns: { email: true, emailVerified: true, createdAt: true, role: true },
  })
  if (
    !author?.email ||
    !mayReceiveMail(author) ||
    !maySeeSessions({ id: authorId, role: author.role })
  ) {
    return
  }

  const { default: NewParticipant } = await import('@/emails/new-participant')
  const participant = await db.query.users.findFirst({
    where: eq(users.id, participantId),
    columns: { name: true },
  })

  await sendEmails([
    {
      to: author.email,
      subject: `[GDGoC Yonsei] 새로운 참가자가 등록했습니다.`,
      react: NewParticipant({
        session: {
          name: session.nameKo,
          location: session.locationKo!,
          startAt: session.startAt?.toISOString() ?? 'TBD',
          endAt: session.endAt?.toISOString() ?? 'TBD',
          leftCapacity: session.maxCapacity
            ? session.maxCapacity - session.userToSession.length - 1
            : 0,
        },
        participantName: participant?.name ?? '',
      }),
    },
  ])
}
