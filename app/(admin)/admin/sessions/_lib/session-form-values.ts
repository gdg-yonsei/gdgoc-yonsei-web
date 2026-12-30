// 폼은 클라이언트 컴포넌트라 넘긴 필드가 모두 브라우저로 간다. 저장된 세션과 기수에는 멤버의 연락처까지 있으므로
// 폼이 쓰는 값만 고른다.
import type { getGeneration } from '@/lib/server/fetcher/admin/get-generation'
import type { getSession } from '@/lib/server/fetcher/admin/get-session'

type SavedSession = NonNullable<Awaited<ReturnType<typeof getSession>>>

export type SessionFormValues = ReturnType<typeof toSessionFormValues>

export type SessionPartOption = {
  id: number
  name: string
  memberIds: string[]
}

export function toSessionPartOptions(
  generation: Awaited<ReturnType<typeof getGeneration>> | null
): SessionPartOption[] {
  return (generation?.parts ?? []).map((part) => ({
    id: part.id,
    name: part.name,
    memberIds: part.usersToParts.map(({ user }) => user.id),
  }))
}

/** `datetime-local` 입력값(`YYYY-MM-DDTHH:MM`). 세션 시각은 서울 시각을 UTC 라벨로 저장한다. */
function toDateTimeLocal(value: Date | null) {
  return value?.toISOString().slice(0, 16) ?? ''
}

export function toSessionFormValues(session: SavedSession) {
  return {
    name: session.name,
    nameKo: session.nameKo,
    type: session.type,
    category: session.category,
    startAt: toDateTimeLocal(session.startAt),
    endAt: toDateTimeLocal(session.endAt),
    location: session.location,
    locationKo: session.locationKo,
    partId: session.partId,
    internalOpen: session.internalOpen,
    publicOpen: session.publicOpen,
    maxCapacity: session.maxCapacity,
    participantIds: session.userToSession.map(({ userId }) => userId),
    description: session.description,
    descriptionKo: session.descriptionKo,
    displayOnWebsite: session.displayOnWebsite,
    mainImage: session.mainImage,
    images: session.images,
  }
}
