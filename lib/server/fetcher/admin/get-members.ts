// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'

import { cache } from 'react'
import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { effectiveRole, users } from '@/db/schema/users'
import { usersToParts } from '@/db/schema/users-to-parts'
import { type AdminGenerationScope } from '@/lib/server/admin-generation-scope'

/** 멤버 목록의 한 행. 멤버가 여러 기수에 속하면 기수마다 한 행씩 나온다. */
export type AdminMemberListItem = {
  id: string
  name: string | null
  firstName: string | null
  firstNameKo: string | null
  lastName: string | null
  lastNameKo: string | null
  role: string
  image: string | null
  part: string | null
  generationId: number | null
  generation: string | null
  isForeigner: boolean
}

/** 한 기수 안에 소속이 여럿이면 주 소속(Primary) 파트를 대표로 고른다. */
const membershipPriority = sql<number>`
  CASE
    WHEN ${usersToParts.userType} = 'Primary' THEN 0
    ELSE 1
  END
`

// 승인 멤버의 소속을 (멤버, 기수)마다 대표 한 행과 나머지로 나눠 읽는다.
// 대표 행의 정렬은 최신 기수, 파트 이름, 이름 순이다.
async function readMemberships(scope: AdminGenerationScope) {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      firstName: users.firstName,
      firstNameKo: users.firstNameKo,
      lastName: users.lastName,
      lastNameKo: users.lastNameKo,
      role: effectiveRole,
      image: users.image,
      part: parts.name,
      generationId: generations.id,
      generation: generations.name,
      isForeigner: users.isForeigner,
    })
    .from(users)
    .leftJoin(usersToParts, eq(users.id, usersToParts.userId))
    .leftJoin(parts, eq(usersToParts.partId, parts.id))
    .leftJoin(generations, eq(parts.generationsId, generations.id))
    .where(
      scope.kind === 'generation'
        ? and(
            ne(users.role, 'UNVERIFIED'),
            eq(generations.id, scope.generationId)
          )
        : ne(users.role, 'UNVERIFIED')
    )
    .orderBy(
      users.id,
      generations.id,
      membershipPriority,
      asc(parts.displayOrder),
      asc(parts.id),
      desc(users.updatedAt)
    )

  // 앞선 행이 그 멤버의 그 기수를 대표한다. SQLite에는 DISTINCT ON이 없어 여기서 고른다.
  const representatives = new Map<string, (typeof rows)[number]>()
  const others: typeof rows = []
  for (const row of rows) {
    const key = `${row.id} ${row.generationId}`
    if (representatives.has(key)) others.push(row)
    else representatives.set(key, row)
  }

  const sorted = [...representatives.values()].sort((left, right) => {
    const generationDifference =
      (right.generationId ?? 0) - (left.generationId ?? 0)
    if (generationDifference !== 0) {
      return generationDifference
    }

    const partName = (left.part ?? '').localeCompare(right.part ?? '')
    if (partName !== 0) {
      return partName
    }

    return (left.name ?? '').localeCompare(right.name ?? '')
  })

  return { representatives: sorted, others }
}

// 승인 멤버는 (멤버, 기수)마다 한 행이다. 선택 기수 소속만 또는 전체 기수를 반환한다.
// 범위가 null이면 접근할 수 있는 기수가 없다는 뜻이라 빈 목록이다. 전체 조회는 { kind: 'all' }을 명시해야 한다.
export const getMembers = cache(async (scope: AdminGenerationScope | null) =>
  scope ? (await readMemberships(scope)).representatives : []
)

/** 전체 기수의 승인 멤버를 소속마다 한 행씩. 한 기수에 파트가 여럿이면 대표 행이 앞에 온다. */
export async function getAllMemberships() {
  const { representatives, others } = await readMemberships({ kind: 'all' })
  return [...representatives, ...others]
}
