/**
 * 하루 한 번 도는 정리. 스케줄러가 없어 수집 API가 응답 뒤에 부른다(서버가 새로 뜬 뒤 첫 방문에도 한 번 돈다).
 * 하나가 실패해도 나머지는 돈다.
 */
import 'server-only'

import { pruneUnusedOauthClients } from '@/lib/mcp/client-registry'
import { pruneExpiredAnalytics } from '@/lib/server/analytics/collect/retention'
import { logger } from '@/lib/server/logger'
import { cleanUpAllAbandonedUploads } from '@/lib/server/services/admin/images/lifecycle'
import { runStoredImageMaintenance } from '@/lib/server/services/admin/images/maintenance'

const TASKS: Array<[scope: string, run: (now: Date) => Promise<unknown>]> = [
  ['maintenance.analytics', pruneExpiredAnalytics],
  ['maintenance.uploads', cleanUpAllAbandonedUploads],
  ['maintenance.oauth-clients', pruneUnusedOauthClients],
  // 처음 한 번은 버킷 전체를 읽어 오래 걸린다. 마지막에 둔다.
  ['maintenance.images', runStoredImageMaintenance],
]

export async function runDailyMaintenance(now: Date): Promise<void> {
  for (const [scope, run] of TASKS) {
    try {
      const removed = await run(now)
      if (typeof removed === 'number' && removed > 0)
        logger.info(scope, 'Removed expired rows', { removed })
    } catch (error) {
      logger.error(scope, error)
    }
  }
}
