// 권한·기수별 조회는 공유 캐시하지 않는다. 호출부가 권한을 먼저 확인해야 한다.
import 'server-only'
import { cache } from 'react'
import { db } from '@/db'
import { effectiveRole, users } from '@/db/schema/users'
import { desc, eq, sql } from 'drizzle-orm'
import { usersToParts } from '@/db/schema/users-to-parts'
import { parts } from '@/db/schema/parts'
import { generations } from '@/db/schema/generations'

// SQLite는 내림차순에서 NULL을 끝에 둔다.
const latestGeneration = sql`${generations.id} desc nulls first`

// 대표 소속은 선택한 generationId, 없으면 최신 기수다. Better Auth ID는 임의 문자열이므로 UUID 검증하지 않는다.
export const getMember = cache(
  async (userId: string, generationId?: number | null) => {
    const result = await db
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
        email: users.email,
        githubId: users.githubId,
        instagramId: users.instagramId,
        linkedInId: users.linkedInId,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        isForeigner: users.isForeigner,
        generationId: generations.id,
        generation: generations.name,
        major: users.major,
        studentId: users.studentId,
        telephone: users.telephone,
        sessionNotiEmail: users.sessionNotiEmail,
      })
      .from(users)
      .where(eq(users.id, userId))
      .leftJoin(usersToParts, eq(usersToParts.userId, users.id))
      .leftJoin(parts, eq(parts.id, usersToParts.partId))
      .leftJoin(generations, eq(generations.id, parts.generationsId))
      .orderBy(
        generationId
          ? desc(
              sql<number>`CASE WHEN ${generations.id} = ${generationId} THEN 1 ELSE 0 END`
            )
          : latestGeneration,
        latestGeneration,
        desc(parts.id),
        desc(users.updatedAt)
      )
      .limit(1)

    return result[0]
  }
)
