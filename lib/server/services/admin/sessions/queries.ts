import 'server-only'

import { getSession } from '@/lib/server/fetcher/admin/get-session'
import {
  getSessions,
  type AdminSessionListItem,
} from '@/lib/server/fetcher/admin/get-sessions'
import {
  authorize,
  canAccessGeneration,
} from '@/lib/server/services/admin/authorize'
import { resolveRequestedGenerationScope } from '@/lib/server/services/admin/generation-scope'
import { toPublicUser } from '@/lib/server/services/admin/public-user'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { sessionWallClockNow } from '@/lib/format/datetime'
import {
  NOT_FOUND,
  type SessionInput,
} from '@/lib/server/services/admin/sessions/shared'

export async function listSessions(
  actor: Actor,
  { generation }: { generation?: number | 'all' | undefined } = {}
): Promise<ServiceResult<AdminSessionListItem[]>> {
  const authorization = authorize(actor, 'get', 'sessionsPage')
  if (!authorization.ok) return authorization

  const resolved = await resolveRequestedGenerationScope(actor, generation)
  if (!resolved.ok) return resolved
  const scope = resolved.data
  if (!scope) return ok([])

  return ok(await getSessions(scope))
}

type SessionRow = NonNullable<Awaited<ReturnType<typeof getSession>>>

function partOf({ part }: SessionRow) {
  return part
    ? {
        id: part.id,
        name: part.name,
        generationId: part.generationsId,
        generationName: part.generation?.name ?? null,
      }
    : null
}

function toSessionDetail(session: SessionRow) {
  const { userToSession: participants, author, ...fields } = session
  return {
    ...fields,
    access: 'full' as const,
    part: partOf(session),
    author: author ? toPublicUser(author) : null,
    participantCount: participants.length,
    participants: participants.map((row) => toPublicUser(row.user)),
  }
}

/** 다른 기수의 열린 세션에서 신청에 필요한 정보. 참가자 명단, 작성자, 이미지는 넣지 않는다. */
function toRegistrationView(session: SessionRow) {
  return {
    access: 'registration' as const,
    id: session.id,
    name: session.name,
    nameKo: session.nameKo,
    description: session.description,
    descriptionKo: session.descriptionKo,
    location: session.location,
    locationKo: session.locationKo,
    startAt: session.startAt,
    endAt: session.endAt,
    maxCapacity: session.maxCapacity,
    participantCount: session.userToSession.length,
    internalOpen: session.internalOpen,
    publicOpen: session.publicOpen,
    type: session.type,
    category: session.category,
    partId: session.partId,
    part: partOf(session),
  }
}

export type SessionDetail = ReturnType<typeof toSessionDetail>
export type SessionRegistrationView = ReturnType<typeof toRegistrationView>

/** 요청자가 볼 수 있는 범위로 줄인 세션. 저장된 행과 명단은 `full`일 때만 들어 있다. */
export type ViewableSession =
  | { access: 'full'; session: SessionRow }
  | { access: 'registration'; session: SessionRegistrationView }

const GENERATION_DENIED = 'You cannot view sessions of this generation.'

/**
 * 세션을 읽어 요청자가 볼 수 있는 범위로 돌려준다. 웹 상세·신청 화면과 MCP가 함께 쓴다.
 * - 작성자, 참가자, 그 기수에 접근할 수 있는 사람(LEAD 포함)은 전체를 본다.
 * - 그 밖의 사람은 신청이 열려 있고 끝나지 않은 세션에서 신청에 필요한 정보만 본다.
 * - 나머지는 FORBIDDEN이다. 세션 ID는 공개 페이지에 드러나므로, ID만 알아서는 다른 기수의
 *   참가자 명단이나 공개 전 세션을 읽을 수 없어야 한다.
 */
export async function getViewableSession(
  actor: Actor,
  sessionId: string
): Promise<ServiceResult<ViewableSession>> {
  const authorization = authorize(actor, 'get', 'sessionsPage')
  if (!authorization.ok) return authorization

  const session = await getSession(sessionId)
  if (!session) return fail('NOT_FOUND', NOT_FOUND)

  if (
    session.authorId === actor.userId ||
    session.userToSession.some((row) => row.userId === actor.userId) ||
    (await canAccessGeneration(actor, session.part?.generationsId))
  ) {
    return ok({ access: 'full', session })
  }

  // 신청 서비스(registerForSession)와 같은 조건. endAt 은 Seoul 벽시계를 UTC 라벨로 저장한 값이다.
  const openForRegistration =
    Boolean(session.internalOpen || session.publicOpen) &&
    (session.endAt === null || session.endAt > sessionWallClockNow())
  if (!openForRegistration) return fail('FORBIDDEN', GENERATION_DENIED)

  return ok({ access: 'registration', session: toRegistrationView(session) })
}

export async function getSessionDetail(
  actor: Actor,
  sessionId: string
): Promise<ServiceResult<SessionDetail | SessionRegistrationView>> {
  const viewable = await getViewableSession(actor, sessionId)
  if (!viewable.ok) return viewable

  return ok(
    viewable.data.access === 'full'
      ? toSessionDetail(viewable.data.session)
      : viewable.data.session
  )
}

/**
 * 상세 조회 결과를 세션 검증 스키마의 입력 형태로 되돌린다(부분 수정 병합용).
 * 신청용 정보에는 명단과 이미지가 없어 빈 값이 된다. 그 범위만 볼 수 있는 사람은 세션을 고칠 수
 * 없으므로(updateSession이 먼저 거부한다) 빈 값이 저장되는 일은 없다.
 */
export function sessionToInput(
  detail: SessionDetail | SessionRegistrationView
): SessionInput {
  const full = 'participants' in detail ? detail : null
  return {
    name: detail.name,
    nameKo: detail.nameKo,
    description: detail.description ?? '',
    descriptionKo: detail.descriptionKo ?? '',
    mainImage: full?.mainImage ?? null,
    contentImages: full?.images ?? [],
    location: detail.location ?? '',
    locationKo: detail.locationKo ?? '',
    maxCapacity: detail.maxCapacity ?? 1,
    internalOpen: detail.internalOpen ?? false,
    publicOpen: detail.publicOpen ?? false,
    startAt: detail.startAt as Date,
    endAt: detail.endAt as Date,
    partId: String(detail.partId ?? ''),
    participantId:
      full?.participants.map((participant) => participant.id) ?? [],
    type: detail.type ?? 'Part Session',
    category: detail.category,
    displayOnWebsite: full?.displayOnWebsite ?? true,
  }
}
