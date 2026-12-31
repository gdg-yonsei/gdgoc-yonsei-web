import 'server-only'

import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm'
import { db } from '@/db'
import { guard, inList, insertAll, isGuardFailure, runBatch } from '@/db/batch'
import { mcpImageUpload } from '@/db/schema/mcp-image-upload'

export type UploadKind = 'presigned' | 'import' | 'web'

/** 넘은 한도. `count`는 기록 수(windowStart 뒤), `bytes`는 sizeBytes 합(byteWindowStart 뒤). */
export type LimitExceeded = 'count' | 'bytes'

type ReserveRequest = {
  userId: string
  kind: UploadKind
  /** sizeBytes는 선언한 크기. 받기 전에는 알 수 없는 URL 가져오기만 null이다. */
  uploads: readonly { objectKey: string | null; sizeBytes: number | null }[]
  expiresAt: Date
  limit: number
  windowStart: Date
  byteLimit: number
  byteWindowStart: Date
}

/** 이미 쓴 양에 이번 요청을 더해도 한도 안인지 묻는 조건 둘. */
function withinLimits(request: ReserveRequest) {
  const usedSince = (windowStart: Date) =>
    and(
      eq(mcpImageUpload.userId, request.userId),
      gt(mcpImageUpload.createdAt, windowStart)
    )
  // 크기를 모르는 업로드도 한도가 남아 있을 때만 시작하도록 1바이트로 센다.
  const requestedBytes = request.uploads.reduce(
    (total, upload) => total + (upload.sizeBytes ?? 1),
    0
  )
  return {
    count: sql`(select count(*) from ${mcpImageUpload}
      where ${usedSince(request.windowStart)}) + ${request.uploads.length} <= ${request.limit}`,
    // 예전 코드가 만든 기록은 sizeBytes가 null이다. 개수에는 들어가고 용량에는 0으로 들어간다.
    bytes: sql`(select coalesce(sum(${mcpImageUpload.sizeBytes}), 0) from ${mcpImageUpload}
      where ${usedSince(request.byteWindowStart)}) + ${requestedBytes} <= ${request.byteLimit}`,
  }
}

// 한도 확인과 예약을 한 batch로 실행해 동시 요청이 같은 잔여 한도를 쓰지 않게 한다.
// 웹과 MCP가 같은 기록을 쓰므로 한도도 함께 센다. 거절된 기록도 한도에 포함된다.
// uploads를 모두 예약할 수 없으면 하나도 예약하지 않는다.
export async function reserveUploads(
  request: ReserveRequest
): Promise<{ ids: string[] } | { exceeded: LimitExceeded }> {
  if (request.uploads.length < 1) return { ids: [] }

  const within = withinLimits(request)
  // 웹 업로드에는 완료 단계가 없어 발급할 때 완료로 적는다. 예전 코드는 완료되지 않은 기록의 객체를
  // 참조 확인 없이 지우므로, 예전 코드로 되돌려도 저장된 웹 이미지가 지워지지 않게 하려는 것이다.
  const completedAt = request.kind === 'web' ? new Date() : null
  const rows = request.uploads.map((upload) => ({
    id: crypto.randomUUID(),
    userId: request.userId,
    kind: request.kind,
    objectKey: upload.objectKey,
    sizeBytes: upload.sizeBytes,
    expiresAt: request.expiresAt,
    completedAt,
  }))
  try {
    await runBatch([
      guard(sql`${within.count} and ${within.bytes}`),
      ...insertAll(mcpImageUpload, rows),
    ])
  } catch (error) {
    if (!isGuardFailure(error)) throw error
    const [state] = await db
      .select({ countLeft: within.count.mapWith(Boolean) })
      .from(sql`(select 1)`)
    return { exceeded: state?.countLeft ? 'bytes' : 'count' }
  }
  return { ids: rows.map((row) => row.id) }
}

export async function assignUploadKey(id: string, objectKey: string) {
  await db
    .update(mcpImageUpload)
    .set({ objectKey })
    .where(eq(mcpImageUpload.id, id))
}

// 정리에 임대된 객체는 곧 삭제되므로 완료가 false면 URL을 반환하지 않는다.
// 둘 다 조건을 단 UPDATE 한 문장이라 완료와 정리가 동시에 성공하지 않는다.
// sizeBytes는 예약할 때 크기를 몰랐던 URL 가져오기가 실제로 받은 크기를 적을 때 넘긴다.
export async function markUploadCompleted(
  objectKey: string,
  sizeBytes?: number
): Promise<boolean> {
  const updated = await db
    .update(mcpImageUpload)
    .set({ completedAt: new Date(), sizeBytes })
    .where(
      and(
        eq(mcpImageUpload.objectKey, objectKey),
        isNull(mcpImageUpload.completedAt),
        isNull(mcpImageUpload.rejectedAt),
        isNull(mcpImageUpload.claimedAt),
        // 거절한 업로드는 바로 만료시켜 둔다(`rejectUpload`). 같은 키로 다시 완료하지 못한다.
        gt(mcpImageUpload.expiresAt, new Date())
      )
    )
    .returning({ id: mcpImageUpload.id })
  return updated.length > 0
}

/** 거절된 업로드. 줄은 남겨 시간당 한도에 계속 포함되게 한다. */
export async function markUploadRejected(
  target: { id: string } | { objectKey: string }
) {
  await db
    .update(mcpImageUpload)
    .set({ rejectedAt: new Date() })
    .where(
      'id' in target
        ? eq(mcpImageUpload.id, target.id)
        : eq(mcpImageUpload.objectKey, target.objectKey)
    )
}

/**
 * 저장하려는 이미지의 기록 만료를 `until`로 미뤄, 저장이 끝나기 전에 정리가 객체를 지우지 못하게 한다.
 * 이미 정리에 잡힌 키를 돌려준다. 그 객체는 곧 지워질 수 있으므로 저장하면 안 된다.
 * 기록이 없는 키(기록을 남기기 전에 올린 객체)와 끝난 기록은 건드리지 않는다.
 * 미루기와 잡혔는지 확인을 한 문장으로 해, 정리의 임대(UPDATE)와 순서가 섞이지 않게 한다.
 */
export async function holdUploadsForSave(
  objectKeys: readonly string[],
  until: Date
): Promise<string[]> {
  if (objectKeys.length === 0) return []
  const held = await db
    .update(mcpImageUpload)
    .set({
      expiresAt: sql`case when ${mcpImageUpload.claimedAt} is null
        then max(${mcpImageUpload.expiresAt}, ${sql.param(until, mcpImageUpload.expiresAt)})
        else ${mcpImageUpload.expiresAt} end`,
    })
    .where(
      and(
        inList(mcpImageUpload.objectKey, objectKeys),
        isNull(mcpImageUpload.rejectedAt)
      )
    )
    .returning({
      objectKey: mcpImageUpload.objectKey,
      claimedAt: mcpImageUpload.claimedAt,
    })
  return held.flatMap(({ objectKey, claimedAt }) =>
    claimedAt && objectKey ? [objectKey] : []
  )
}

/**
 * 이미지를 저장할 때 만든 복사본을 기록한다. 복사한 뒤 DB 저장이 실패하면 복사본을 가리키는 행이 없으므로,
 * 만료 정리가 쓰이지 않는 복사본을 지울 수 있게 복사하기 전에 남긴다. 저장된 복사본은 정리가 참조를
 * 확인하고 남긴다. 사용자를 적지 않아 개수·용량 한도에 들어가지 않는다(한도는 올린 원본으로 이미 셌다).
 * 웹 업로드처럼 완료로 적어, 예전 코드로 되돌려도 참조 확인 없이 지워지지 않게 한다.
 */
export async function recordImageCopies(
  objectKeys: readonly string[],
  expiresAt: Date
) {
  if (objectKeys.length === 0) return
  await runBatch(
    insertAll(
      mcpImageUpload,
      objectKeys.map((objectKey) => ({
        kind: 'copy' as const,
        objectKey,
        expiresAt,
        completedAt: new Date(),
      }))
    )
  )
}

/**
 * 지웠지만 버킷이 잠겨 아직 남은 이미지를 만료된 업로드로 적는다. 잠금이 풀리면 만료 정리가 쓰이는 곳이 없는지 다시 보고
 * 지운다. 닫힌 기록이 있으면 다시 연다. 열린 기록은 정리가 이미 맡고 있고 저장하려고 만료를 미뤄 뒀을 수 있어 그대로 둔다.
 */
export async function recordRemovedImages(objectKeys: readonly string[]) {
  if (objectKeys.length === 0) return
  const expired = {
    expiresAt: new Date(),
    completedAt: null,
    rejectedAt: null,
    claimedAt: null,
  }
  await runBatch(
    insertAll(
      mcpImageUpload,
      objectKeys.map((objectKey) => ({
        kind: 'removed' as const,
        objectKey,
        ...expired,
      }))
    ).map((insert) =>
      insert.onConflictDoUpdate({
        target: mcpImageUpload.objectKey,
        set: expired,
        setWhere: isNotNull(mcpImageUpload.rejectedAt),
      })
    )
  )
}

// UPDATE 한 문장으로 최대 limit개를 임대하므로 동시에 불려도 같은 기록을 두 번 잡지 않는다.
// leaseMs가 지난 실패 건은 재시도한다.
// 객체를 지웠거나 남기기로 확인한 뒤에만 finishUploadCleanup으로 완료해야 한다.
// 대상은 만료된 기록 가운데 (1) 완료되지 않은 것 (2) 웹 업로드와 저장할 때 만든 복사본(만들 때 완료로 적는다)
// (3) 완료된 지 오래돼(createdAt이 settledBefore 앞) 기록을 지울 때가 된 MCP 업로드다.
export async function claimExpiredUploads(
  now: Date,
  limit: number,
  leaseMs: number,
  settledBefore: Date
): Promise<{ id: string; objectKey: string | null; createdAt: Date }[]> {
  const claimable = db
    .select({ id: mcpImageUpload.id })
    .from(mcpImageUpload)
    .where(
      and(
        isNull(mcpImageUpload.rejectedAt),
        lt(mcpImageUpload.expiresAt, now),
        or(
          isNull(mcpImageUpload.completedAt),
          inArray(mcpImageUpload.kind, ['web', 'copy']),
          lt(mcpImageUpload.createdAt, settledBefore)
        ),
        or(
          isNull(mcpImageUpload.claimedAt),
          lt(mcpImageUpload.claimedAt, new Date(now.getTime() - leaseMs))
        )
      )
    )
    .orderBy(mcpImageUpload.expiresAt)
    .limit(limit)

  return db
    .update(mcpImageUpload)
    .set({ claimedAt: now })
    .where(sql`${mcpImageUpload.id} in (${claimable})`)
    .returning({
      id: mcpImageUpload.id,
      objectKey: mcpImageUpload.objectKey,
      createdAt: mcpImageUpload.createdAt,
    })
}

// 정리가 끝난 기록을 닫는다(객체를 지웠거나, 쓰이고 있어 남겼거나, 키가 없거나).
// 닫힌 기록도 24시간 용량 한도에 들어가므로 여기서 지우지 않고 pruneSettledUploads가 나중에 지운다.
export async function finishUploadCleanup(id: string) {
  await db
    .update(mcpImageUpload)
    .set({ rejectedAt: new Date() })
    .where(eq(mcpImageUpload.id, id))
}

// 닫힌 기록만 지운다. 완료된 기록은 정리가 객체를 확인하고 닫은 뒤에 지워진다.
export async function pruneSettledUploads(before: Date) {
  await db
    .delete(mcpImageUpload)
    .where(
      and(
        lt(mcpImageUpload.createdAt, before),
        isNotNull(mcpImageUpload.rejectedAt)
      )
    )
}

// 거절 객체를 지우지 못하면 거절로 닫지 않고 즉시 만료시켜 정리에서 재시도한다. 한도에는 계속 포함된다.
// 완료 표시를 남기면 정리가 2일 뒤에야 가져가므로(claimExpiredUploads) 함께 지운다.
export async function expireUploadNow(
  target: { id: string } | { objectKey: string }
) {
  await db
    .update(mcpImageUpload)
    .set({ expiresAt: new Date(), completedAt: null })
    .where(
      'id' in target
        ? eq(mcpImageUpload.id, target.id)
        : eq(mcpImageUpload.objectKey, target.objectKey)
    )
}

/** 주어진 키 가운데 닫히지 않은 업로드 기록이 있는 키. 그 객체는 만료 정리가 맡는다. */
export async function findOpenUploadKeys(
  objectKeys: readonly string[]
): Promise<ReadonlySet<string>> {
  if (objectKeys.length === 0) return new Set()
  const open = await db
    .select({ objectKey: mcpImageUpload.objectKey })
    .from(mcpImageUpload)
    .where(
      and(
        inList(mcpImageUpload.objectKey, objectKeys),
        isNull(mcpImageUpload.rejectedAt)
      )
    )
  return new Set(
    open.flatMap(({ objectKey }) => (objectKey ? [objectKey] : []))
  )
}

/** `userId`가 `since` 뒤에 웹에서 올리기 시작한 이미지 가운데 최근 `limit`개. 오래된 것부터 돌려준다. */
export async function findRecentWebUploads(request: {
  userId: string
  keyPrefix: string
  since: Date
  limit: number
}): Promise<{ objectKey: string; createdAt: Date }[]> {
  const recent = await db
    .select({
      objectKey: mcpImageUpload.objectKey,
      createdAt: mcpImageUpload.createdAt,
    })
    .from(mcpImageUpload)
    .where(
      and(
        eq(mcpImageUpload.userId, request.userId),
        eq(mcpImageUpload.kind, 'web'),
        gte(mcpImageUpload.createdAt, request.since),
        sql`instr(${mcpImageUpload.objectKey}, ${request.keyPrefix}) = 1`,
        // 정리가 잡았거나 끝낸 객체는 지워졌거나 곧 지워진다.
        isNull(mcpImageUpload.claimedAt),
        isNull(mcpImageUpload.rejectedAt)
      )
    )
    // 함께 올린 여러 장은 시각이 같다. 넣은 순서(rowid)가 고른 순서다.
    .orderBy(desc(mcpImageUpload.createdAt), sql`${mcpImageUpload}.rowid desc`)
    .limit(request.limit)
  return recent
    .reverse()
    .flatMap(({ objectKey, createdAt }) =>
      objectKey ? [{ objectKey, createdAt }] : []
    )
}
