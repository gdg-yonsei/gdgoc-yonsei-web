// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'

import { cache } from 'react'
import { asc, count, eq, sql } from 'drizzle-orm'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { usersToParts } from '@/db/schema/users-to-parts'
import { type AdminGenerationScope } from '@/lib/server/admin-generation-scope'

export type AdminPartListItem = {
  id: number
  name: string
  description: string | null
  displayOrder: number
  memberCount: number
  generationId: number | null
  generationName: string | null
}

// 범위가 null이면 접근할 수 있는 기수가 없다는 뜻이라 빈 목록이다. 전체 조회는 { kind: 'all' }을 명시해야 한다.
export const getParts = cache(async (scope: AdminGenerationScope | null) => {
  if (!scope) return []

  return (
    db
      .select({
        id: parts.id,
        name: parts.name,
        description: parts.description,
        displayOrder: parts.displayOrder,
        memberCount: count(usersToParts.userId),
        generationId: generations.id,
        generationName: generations.name,
      })
      .from(parts)
      .leftJoin(generations, eq(parts.generationsId, generations.id))
      .leftJoin(usersToParts, eq(usersToParts.partId, parts.id))
      .where(
        scope.kind === 'generation'
          ? eq(parts.generationsId, scope.generationId)
          : undefined
      )
      .groupBy(parts.id, generations.id)
      // SQLite는 내림차순에서 NULL을 끝에 둔다. 기수가 없는 파트를 앞에 둔다.
      .orderBy(
        sql`${parts.generationsId} desc nulls first`,
        asc(parts.displayOrder),
        asc(parts.id)
      )
  )
})
