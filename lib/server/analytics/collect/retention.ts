/**
 * 보관 기간이 지난 세션을 지운다(조회·이벤트는 FK cascade). 하루 한 번 도는 정리(`lib/server/maintenance.ts`)가 부른다.
 * 인스턴스마다 하루 한 번씩 돌아도 결과가 같다.
 */
import 'server-only'

import { inArray, lt } from 'drizzle-orm'
import { db } from '@/db'
import { analyticsSessions } from '@/db/schema/analytics'
import { RETENTION_MONTHS } from '@/lib/analytics/constants'

// 한 번에 지우는 행을 제한해 긴 잠금을 피한다.
const PRUNE_BATCH_SIZE = 10_000

/** 지금부터 26개월 전 시각. 마지막 활동이 이보다 이전인 세션이 삭제 대상이다. */
export function retentionCutoff(now: Date): Date {
  const cutoff = new Date(now.getTime())
  cutoff.setUTCMonth(cutoff.getUTCMonth() - RETENTION_MONTHS)
  return cutoff
}

/** 지운 세션 수를 돌려준다. */
export async function pruneExpiredAnalytics(now: Date): Promise<number> {
  const cutoff = retentionCutoff(now)
  let total = 0
  for (;;) {
    const expired = db
      .select({ id: analyticsSessions.id })
      .from(analyticsSessions)
      .where(lt(analyticsSessions.lastSeenAt, cutoff))
      .limit(PRUNE_BATCH_SIZE)
    const deleted = await db
      .delete(analyticsSessions)
      .where(inArray(analyticsSessions.id, expired))
      .returning({ id: analyticsSessions.id })
    total += deleted.length
    if (deleted.length < PRUNE_BATCH_SIZE) return total
  }
}
