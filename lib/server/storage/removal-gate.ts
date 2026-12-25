// 운영 버킷의 이미지를 지우거나 고쳐도 되는지. 전환하기 전에는 옛 사이트가 같은 버킷을 쓰고, 이 D1은 뒤처진 복사본이다.
// 여기서 쓰이지 않는 것으로 보이는 이미지가 옛 사이트에서는 쓰이고 있을 수 있다.
import 'server-only'

import { and, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/db'
import { maintenanceTasks } from '@/db/schema/maintenance-tasks'
import { PRODUCTION_IMAGE_BUCKET } from '@/lib/deployment-targets'
import { getR2BucketEnv } from '@/lib/server/env'
import { logger } from '@/lib/server/logger'

/** 마지막 데이터 복사를 확인한 뒤에만 생기는 행(scripts/migrate/postgres-to-d1.ts `verify --final`). */
const COPY_MARK = 'postgres-copy'

// 한 번 생긴 표시는 없어지지 않으므로 있다는 것만 기억한다. 없다는 답을 기억하면 전환한 뒤에도 막힌 isolate가 남는다.
let copied = false

/** 다른 버킷(시험 배포, 로컬)은 옛 사이트와 나눠 쓰지 않으므로 언제나 된다. 표시를 읽지 못하면 안 되는 것으로 본다. */
export async function mayRemoveImages(): Promise<boolean> {
  // 버킷 이름이 없는 것은 막힌 것이 아니라 설정 오류이므로 예외 그대로 둔다.
  if (getR2BucketEnv().R2_BUCKET_NAME !== PRODUCTION_IMAGE_BUCKET) return true
  if (copied) return true
  try {
    const marks = await db
      .select({ name: maintenanceTasks.name })
      .from(maintenanceTasks)
      .where(
        and(
          eq(maintenanceTasks.name, COPY_MARK),
          isNotNull(maintenanceTasks.finishedAt)
        )
      )
    copied = marks.length > 0
    return copied
  } catch (error) {
    logger.error('r2.removal-gate', error)
    return false
  }
}

/** 막혀서 건너뛴 이미지의 수를 남긴다. 키는 남기지 않는다. */
export function logSkippedRemoval(imageKeyCount: number) {
  logger.warn(
    'r2.removal-gate',
    'Images were kept: the final data copy is not marked complete',
    { imageKeyCount }
  )
}
