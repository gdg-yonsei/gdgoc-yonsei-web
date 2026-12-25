// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'

import { db } from '@/db'
import { users } from '@/db/schema/users'
import { ne } from 'drizzle-orm'
import { canNonLeadAddToPart } from '@/lib/server/services/admin/authorize'

// 선택기가 기수·파트를 조합해 거르도록 대표 소속 대신 승인된 멤버의 모든 소속을 읽는다.
export async function getPartMemberOptions() {
  const options = await db.query.users.findMany({
    where: ne(users.role, 'UNVERIFIED'),
    columns: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      firstNameKo: true,
      lastNameKo: true,
      isForeigner: true,
    },
    with: {
      usersToParts: {
        columns: {},
        with: {
          part: {
            columns: { id: true, name: true, generationsId: true },
            with: { generation: { columns: { id: true, name: true } } },
          },
        },
      },
    },
  })
  // SQLite의 글자 순서는 바이트 순이라 대문자가 모두 앞에 온다. 사람이 읽는 순서로 여기서 정렬한다.
  return options.sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en')
  )
}

type PartMemberOptionRow = Awaited<
  ReturnType<typeof getPartMemberOptions>
>[number]

/**
 * 파트 폼 선택기에 보낼 후보. LEAD가 아니면 parts 서비스가 받아 주는 사람만 남긴다
 * (`canNonLeadAddToPart`): 아직 어느 기수에도 없거나, 접근 가능한 기수에 이미 속한 멤버.
 * `keepIds`(이미 이 파트에 있는 사람)는 선택된 상태로 보여야 하므로 그대로 둔다.
 */
export function selectablePartMemberOptions(
  members: readonly PartMemberOptionRow[],
  {
    canAccessAll,
    accessibleGenerationIds,
    keepIds = [],
  }: {
    canAccessAll: boolean
    accessibleGenerationIds: readonly number[]
    keepIds?: readonly string[]
  }
): PartMemberOptionRow[] {
  if (canAccessAll) return [...members]

  const accessible = new Set(accessibleGenerationIds)
  const keep = new Set(keepIds)
  return members.filter(
    (member) =>
      keep.has(member.id) ||
      canNonLeadAddToPart(
        accessible,
        member.usersToParts.map(({ part }) => part.generationsId)
      )
  )
}
