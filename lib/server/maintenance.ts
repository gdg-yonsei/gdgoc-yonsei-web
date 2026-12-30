/**
 * 하루 한 번 도는 정리. Worker의 Cron Trigger가 부른다(worker/index.ts, cloudflare.config.ts).
 * 하나가 실패해도 나머지는 돈다.
 */
import 'server-only'

import { pruneUnusedOauthClients } from '@/lib/mcp/client-registry'
import { pruneExpiredAnalytics } from '@/lib/server/analytics/collect/retention'
import { backUpDatabase } from '@/lib/server/backup'
import { logger } from '@/lib/server/logger'
import { cleanUpAllAbandonedUploads } from '@/lib/server/services/admin/images/lifecycle'
import { runStoredImageMaintenance } from '@/lib/server/services/admin/images/maintenance'
import { mayRemoveImages } from '@/lib/server/storage/removal-gate'

const TASKS: Array<[scope: string, run: (now: Date) => Promise<unknown>]> = [
  ['maintenance.analytics', pruneExpiredAnalytics],
  ['maintenance.uploads', cleanUpAllAbandonedUploads],
  ['maintenance.oauth-clients', pruneUnusedOauthClients],
  // 처음 한 번은 버킷 전체를 읽어 오래 걸린다. 마지막에 둔다.
  ['maintenance.images', runStoredImageMaintenance],
]

/** 지우기 전의 데이터를 먼저 백업한다. 운영은 마지막 데이터 복사가 확인될 때까지 아무것도 지우지 않는다(removal-gate.ts). */
export async function runDailyMaintenance(now: Date): Promise<void> {
  try {
    await backUpDatabase(now)
  } catch (error) {
    logger.error('maintenance.backup', error)
  }
  if (!(await mayRemoveImages())) {
    logger.warn('maintenance', 'Skipped: the data copy is not marked complete')
    return
  }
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
