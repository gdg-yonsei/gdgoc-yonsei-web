// 이미 버킷에 있는 객체를 한 번 훑어 고치는 작업. 하루 한 번 도는 작업이 응답 뒤에 부른다.
//
// 1. delete-orphan-profile-images-v1: 프로필 사진을 바꾸거나 계정을 지워도 예전 사진을 지우지 않던 때의
//    `users/` 객체가 공개 주소에 남아 있다. 어디에도 쓰이지 않는 것을 지운다.
// 2. strip-image-metadata-v1: 메타데이터 제거(lib/image-metadata.ts)를 넣기 전에 올라간 사진에는 EXIF의
//    촬영 위치·기기 정보가 그대로 있다. 모든 객체를 훑어, 제거가 내용을 실제로 바꾸는 것만 같은 키에 다시 쓴다.
//    다시 쓴 객체는 새 객체로 보여 1이 지우지 않으므로, 1이 끝난 뒤에만 시작한다.
//
// 진행 상태와 임대는 maintenance_tasks에 둔다. 서버가 도중에 다시 떠도 cursor부터 이어서 하고, 배포 중 두
// 프로세스가 겹쳐도 임대를 가진 하나만 한다. 끝난 작업(finishedAt)은 다시 하지 않는다.
// 운영 버킷의 원본을 고치고 지우는 일이라 운영 배포에서만 돈다(`isProductionDeployment`).
import 'server-only'

import { env } from 'cloudflare:workers'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { db } from '@/db'
import { maintenanceTasks } from '@/db/schema/maintenance-tasks'
import {
  METADATA_STRIPPED_MIME_TYPES,
  stripImageMetadata,
} from '@/lib/image-metadata'
import { getAuthEnv, getImageEnv } from '@/lib/server/env'
import { logger } from '@/lib/server/logger'
import { findReferencedImageKeysOrThrow } from '@/lib/server/storage/image-references'
import {
  deleteImage,
  isPreconditionFailed,
  listImages,
  readImage,
  readImageHead,
  replaceImage,
  type ListedImage,
} from '@/lib/server/storage/r2'
import {
  IMAGE_TYPE_MIME,
  detectImageType,
} from '@/lib/server/uploads/image-signature'
import { findOpenUploadKeys } from '@/lib/server/uploads/upload-records'

export const STRIP_METADATA_TASK = 'strip-image-metadata-v1'
export const DELETE_ORPHANS_TASK = 'delete-orphan-profile-images-v1'

const SCOPE = 'images.maintenance'
/** 운영 버킷의 공개 도메인(lib/image-url.ts). 개발 배포는 `dev.` 호스트를 쓴다. */
const PRODUCTION_IMAGE_HOST = 'image.gdgyonsei.moveto.kr'
const PREFIXES = ['projects/', 'sessions/', 'users/'] as const
/** 임대 시간. 한 묶음을 처리할 때마다 늘린다. 프로세스가 죽으면 이 시간 뒤에 다른 실행이 이어받는다. */
const LEASE_MS = 15 * 60 * 1000
/** 한 묶음(진행 상태를 저장하는 단위)의 객체 수. 다시 쓰기는 객체를 내려받으므로 작게 잡는다. */
const STRIP_BATCH = 20
const ORPHAN_BATCH = 50
/**
 * 다시 쓰려고 메모리에 올리는 객체의 최대 크기. 원본과 결과를 함께 들고 있어 잠깐 이 크기의 세 배쯤을 쓴다(Worker의
 * 메모리는 128MB). Images 바인딩이 받는 최대 크기이기도 하다. 한 번에 하나만 처리한다. 넘는 객체는 건드리지 않고
 * 세어서 로그에 남긴다.
 */
export const MAX_REWRITE_BYTES = 20 * 1024 * 1024
/** 업로드 URL이 살아 있거나 폼이 열려 있을 수 있는 최근 객체는 다시 쓰지 않는다. 하루가 지난 뒤에 다시 훑어 처리한다. */
const RECENT_MS = 24 * 60 * 60 * 1000
/**
 * 이보다 새 객체는 쓰이지 않아도 지우지 않는다. 기록 없이 올린 뒤 아직 저장하지 않았을 수 있다. 만료 정리가 웹
 * 업로드를 기다리는 시간과 같다. 기록이 있는 업로드는 나이와 관계없이 만료 정리에 맡긴다.
 */
const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000
/** 실패했거나 그사이 바뀐 객체가 있으면 다음 실행에서 처음부터 다시 한다. 그런 훑기가 이만큼 되면 닫는다. */
const MAX_FAILED_PASSES = 3

type Counts = Record<string, number>
type Lease = { cursor: string | null; counts: Counts; leaseUntil: Date }
type Clock = () => Date

/**
 * 운영 배포인지. 코드에 운영을 알아보는 기존 방법이 없어, 지킬 대상인 버킷으로 판단한다:
 * 운영 빌드이고, 이미지 도메인이 운영 버킷의 도메인이며, 사이트 주소가 https의 실제 호스트일 때만 운영이다.
 * 로컬 개발·테스트(NODE_ENV), 개발 배포(`dev.` 이미지 도메인), e2e 운영 빌드(사이트 주소가 http://localhost)는
 * 모두 걸러진다. 값이 없거나 읽지 못하면 운영이 아니다.
 */
export function isProductionDeployment(): boolean {
  if (process.env.NODE_ENV !== 'production') return false
  try {
    const site = new URL(getAuthEnv().BETTER_AUTH_URL)
    return (
      new URL(getImageEnv().NEXT_PUBLIC_IMAGE_URL).hostname ===
        PRODUCTION_IMAGE_HOST &&
      site.protocol === 'https:' &&
      site.hostname !== 'localhost'
    )
  } catch {
    return false
  }
}

// 임대는 한 문장의 UPSERT로 잡는다. 끝나지 않았고 임대가 없거나 지난 작업만 잡히므로, 동시에 불려도 하나만 얻는다.
async function claimTask(name: string, at: Date): Promise<Lease | null> {
  const leaseUntil = new Date(at.getTime() + LEASE_MS)
  const [task] = await db
    .insert(maintenanceTasks)
    .values({ name, leaseUntil, updatedAt: at })
    .onConflictDoUpdate({
      target: maintenanceTasks.name,
      set: { leaseUntil, updatedAt: at },
      setWhere: and(
        isNull(maintenanceTasks.finishedAt),
        or(
          isNull(maintenanceTasks.leaseUntil),
          lt(maintenanceTasks.leaseUntil, at)
        )
      ),
    })
    .returning({
      cursor: maintenanceTasks.cursor,
      result: maintenanceTasks.result,
    })
  return task
    ? { cursor: task.cursor, counts: task.result ?? {}, leaseUntil }
    : null
}

async function isFinished(name: string): Promise<boolean> {
  const [task] = await db
    .select({ finishedAt: maintenanceTasks.finishedAt })
    .from(maintenanceTasks)
    .where(eq(maintenanceTasks.name, name))
  return task?.finishedAt != null
}

/**
 * 진행 상태를 저장하고 임대를 늘린다. 임대가 내가 잡은 것 그대로일 때만 쓴다. false면 임대가 끝나
 * 다른 실행이 이어받은 것이므로 멈춰야 한다.
 */
async function saveProgress(
  name: string,
  lease: Lease,
  clock: Clock,
  finished = false
): Promise<boolean> {
  const at = clock()
  const leaseUntil = new Date(at.getTime() + LEASE_MS)
  const saved = await db
    .update(maintenanceTasks)
    .set({
      cursor: lease.cursor,
      result: lease.counts,
      leaseUntil,
      updatedAt: at,
      finishedAt: finished ? at : null,
    })
    .where(
      and(
        eq(maintenanceTasks.name, name),
        eq(maintenanceTasks.leaseUntil, lease.leaseUntil),
        isNull(maintenanceTasks.finishedAt)
      )
    )
    .returning({ name: maintenanceTasks.name })
  if (saved.length === 0) return false
  lease.leaseUntil = leaseUntil
  return true
}

/** 훑기를 처음부터 시작할 때 그 시각을 적는다. 하루가 지나지 않아 건너뛴 객체를 다시 봐야 하는지 정하는 데 쓴다. */
function startPass(lease: Lease, now: Date) {
  if (lease.cursor) return
  const passStartedAt = now.getTime()
  lease.counts = { firstStartedAt: passStartedAt, ...lease.counts }
  lease.counts.passStartedAt = passStartedAt
}

/**
 * 한 번 훑기가 끝났을 때. 남은 객체가 없으면 닫는다. 있으면 닫지 않고 cursor를 비워 다음 실행(하루 뒤)이
 * 처음부터 다시 하게 한다. 이미 고친 객체는 다시 훑어도 바뀌지 않는다.
 * - 실패(`failed`)했거나 처리하는 사이 바뀐(`changed`) 객체: R2 오류는 대부분 일시적이다. 그런 훑기가
 *   MAX_FAILED_PASSES번이 되면 매일 버킷 전체를 읽지 않도록 닫는다. 최근 객체 때문에 다시 훑은 것은 세지 않는다.
 * - 최근이라 건너뛴(`recent`) 객체: 처음 시작한 때부터 이틀이 지난 뒤에 시작한 훑기가 한 번 끝나면, 첫 하루까지
 *   올라온 객체는 모두 본 것이다(배포가 겹치는 동안 예전 코드로 올린 것까지). 그 뒤의 것은 올릴 때 메타데이터를 뺐다.
 */
async function finishPass(name: string, lease: Lease, clock: Clock) {
  const { failed = 0, changed = 0, recent = 0 } = lease.counts
  const { firstStartedAt = 0, passStartedAt = 0 } = lease.counts
  const passes = (lease.counts.passes ?? 0) + 1
  const failedPasses =
    (lease.counts.failedPasses ?? 0) + (failed + changed > 0 ? 1 : 0)
  const counts: Counts = { ...lease.counts, passes, failedPasses }
  const retry =
    (failed + changed > 0 && failedPasses < MAX_FAILED_PASSES) ||
    (recent > 0 && passStartedAt - firstStartedAt < 2 * RECENT_MS)

  lease.cursor = null
  // 다시 훑을 때는 수를 처음부터 센다(마지막으로 훑은 결과가 남는다).
  lease.counts = retry ? { passes, failedPasses, firstStartedAt } : counts
  if (!(await saveProgress(name, lease, clock, !retry))) return

  if (retry) {
    logger.warn(SCOPE, `${name}: some objects are left, will run again`, counts)
  } else if (failed > 0) {
    logger.error(
      SCOPE,
      new Error(`${name}: closed with objects that still fail`),
      counts
    )
  } else {
    logger.info(SCOPE, `${name}: finished`, counts)
  }
}

const count = (counts: Counts, key: string, by = 1) => {
  counts[key] = (counts[key] ?? 0) + by
}

/** `prefixes` 아래 객체를 키 순서로, `after` 다음부터 묶음으로 나열한다. */
async function* listFrom(
  prefixes: readonly string[],
  after: string | null,
  batch: number
): AsyncGenerator<ListedImage[]> {
  for (const prefix of prefixes) {
    const within = after?.startsWith(prefix) ? after : undefined
    // after가 이 접두사보다 뒤의 키면 이 접두사는 이미 끝났다.
    if (after && !within && after > prefix) continue
    let last = within
    for (;;) {
      const { images, done } = await listImages(prefix, last, batch)
      if (images.length > 0) {
        yield images
        last = images.at(-1)!.key
      }
      if (done || images.length === 0) break
    }
  }
}

async function stripped(bytes: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  return new Uint8Array(
    await new Response(stripImageMetadata(source)).arrayBuffer()
  )
}

const toStream = (bytes: Uint8Array) =>
  new Blob([Uint8Array.from(bytes)]).stream()

/**
 * 이미지가 어떻게 보이는지: 형식, 가로·세로, 그리고 방향을 적용해 풀어낸 모든 프레임을 줄여 다시 인코딩한 바이트.
 * 메타데이터는 결과에 남지 않으므로 보이는 모습이 같으면 값도 같다. 풀 수 없으면 예외다.
 */
async function appearance(bytes: Uint8Array): Promise<Buffer> {
  const { width, height } = await env.IMAGES.info(toStream(bytes))
  const preview = await env.IMAGES.input(toStream(bytes))
    .transform({ width: 512, height: 512, fit: 'scale-down' })
    .output({ format: 'image/webp', quality: 90 })
  return Buffer.concat([
    Buffer.from(`${detectImageType(bytes)} ${width}x${height} `),
    Buffer.from(await preview.response().arrayBuffer()),
  ])
}

/** 원본을 되돌릴 수 없으므로, 뺀 결과가 원본과 같은 이미지로 읽힐 때만 쓴다. */
async function isSameImage(original: Uint8Array, result: Uint8Array) {
  try {
    return (await appearance(original)).equals(await appearance(result))
  } catch {
    return false
  }
}

const needsStripping = (head: Uint8Array) => {
  const type = detectImageType(head)
  return (
    type !== null && METADATA_STRIPPED_MIME_TYPES.has(IMAGE_TYPE_MIME[type])
  )
}

const isGone = (error: unknown) =>
  isPreconditionFailed(error) ||
  ['NotFound', 'NoSuchKey'].includes((error as { name?: string }).name ?? '')

/**
 * 객체 하나의 메타데이터를 빼고, 결과(세는 이름)를 돌려준다. 읽기와 쓰기 모두 나열할 때의 ETag를 조건으로 건다.
 * 그 사이에 지워졌거나 다른 내용이 올라온 객체는 건드리지 않는다(`changed`). 지워진 객체를 되살리지 않는다.
 */
async function stripOne(image: ListedImage, now: Date): Promise<string> {
  if (now.getTime() - image.lastModified.getTime() < RECENT_MS) return 'recent'
  try {
    if (image.sizeBytes > MAX_REWRITE_BYTES) {
      if (!needsStripping(await readImageHead(image.key, image.etag))) {
        return 'notImage'
      }
      logger.warn(SCOPE, 'Too large to rewrite, left as it is', {
        key: image.key,
        sizeBytes: image.sizeBytes,
      })
      return 'tooLarge'
    }

    const original = await readImage(image.key, image.etag)
    // GIF와 이미지가 아닌 객체는 처리해도 바뀌지 않는다.
    if (!needsStripping(original.bytes.subarray(0, 32))) return 'notImage'

    const result = await stripped(original.bytes)
    const view = Buffer.from(result.buffer, result.byteOffset, result.length)
    if (view.equals(original.bytes)) return 'unchanged'
    if (!(await isSameImage(original.bytes, result))) {
      logger.warn(SCOPE, 'Result could not be verified, left as it is', {
        key: image.key,
      })
      return 'unverified'
    }

    await replaceImage(image.key, result, {
      etag: image.etag,
      contentType: original.contentType,
    })
    return 'rewritten'
  } catch (error) {
    if (isGone(error)) return 'changed'
    throw error
  }
}

async function stripStoredMetadata(now: Date, clock: Clock) {
  // 쓰이지 않는 사진을 지우기 전에 다시 쓰면 새 객체로 보여 지워지지 않는다.
  if (!(await isFinished(DELETE_ORPHANS_TASK))) return
  const lease = await claimTask(STRIP_METADATA_TASK, clock())
  if (!lease) return
  startPass(lease, now)

  for await (const images of listFrom(PREFIXES, lease.cursor, STRIP_BATCH)) {
    // 한 번에 하나씩 처리해 메모리에 객체 하나(와 그 결과)만 둔다.
    for (const image of images) {
      count(lease.counts, 'scanned')
      try {
        count(lease.counts, await stripOne(image, now))
      } catch (error) {
        count(lease.counts, 'failed')
        logger.error(SCOPE, error, { key: image.key })
      }
    }
    lease.cursor = images.at(-1)!.key
    if (!(await saveProgress(STRIP_METADATA_TASK, lease, clock))) return
  }
  await finishPass(STRIP_METADATA_TASK, lease, clock)
}

/**
 * 묶음 가운데 지워도 되는 키: ORPHAN_MIN_AGE_MS보다 오래됐고, 어떤 행도 쓰지 않고, 닫히지 않은 업로드
 * 기록도 없다. 참조나 기록을 읽지 못하면 예외다(확인하지 못한 채 지우지 않는다).
 */
async function findOrphans(
  images: readonly ListedImage[],
  now: Date
): Promise<{ orphans: string[]; referenced: number }> {
  const keys = images.map((image) => image.key)
  const referenced = await findReferencedImageKeysOrThrow(keys)
  const old = images
    .filter(
      (image) =>
        !referenced.has(image.key) &&
        now.getTime() - image.lastModified.getTime() > ORPHAN_MIN_AGE_MS
    )
    .map((image) => image.key)
  const open = await findOpenUploadKeys(old)
  return {
    orphans: old.filter((key) => !open.has(key)),
    referenced: referenced.size,
  }
}

const SCAN = 'scan:'
const DELETE = 'delete:'

// 두 단계로 한다. 먼저 세 접두사를 모두 훑어 쓰이지 않는 수를 세고(지우지 않는다), 이 DB가 쓰는 `users/`
// 객체가 하나라도 있을 때만 `users/`를 다시 훑으며 지운다. 하나도 없으면 이 DB는 이 버킷의 주인이 아닐 수
// 있다(다른 환경의 DB가 버킷을 함께 쓰는 경우). 그때 "쓰이지 않는 것"은 남의 사진이므로 아무것도 지우지 않는다.
// `projects/`와 `sessions/`는 세기만 한다.
async function deleteOrphanProfileImages(now: Date, clock: Clock) {
  const lease = await claimTask(DELETE_ORPHANS_TASK, clock())
  if (!lease) return
  const { counts } = lease
  const save = () => saveProgress(DELETE_ORPHANS_TASK, lease, clock)

  if (!lease.cursor?.startsWith(DELETE)) {
    const after = lease.cursor?.slice(SCAN.length) || null
    for await (const images of listFrom(PREFIXES, after, ORPHAN_BATCH)) {
      const resource = images[0]!.key.split('/')[0]!
      count(counts, 'scanned', images.length)
      try {
        const { orphans, referenced } = await findOrphans(images, now)
        count(counts, `${resource}Orphans`, orphans.length)
        if (resource === 'users') count(counts, 'usersReferenced', referenced)
      } catch (error) {
        count(counts, 'failed', images.length)
        logger.error(SCOPE, error, { after: images[0]!.key })
      }
      lease.cursor = SCAN + images.at(-1)!.key
      if (!(await save())) return
    }
    lease.cursor = DELETE
    if (!(await save())) return
  }

  // 세다가 실패한 묶음이 있어도 usersReferenced는 실제보다 작을 뿐이고, 지우기 직전에 묶음마다 다시 확인한다.
  if ((counts.usersReferenced ?? 0) === 0) {
    if ((counts.failed ?? 0) === 0) {
      logger.warn(
        SCOPE,
        `${DELETE_ORPHANS_TASK}: no stored row uses an object under users/, deleting nothing`,
        counts
      )
    }
  } else {
    const after = lease.cursor?.slice(DELETE.length) || null
    for await (const images of listFrom(['users/'], after, ORPHAN_BATCH)) {
      try {
        // 세고 난 뒤에 쓰이게 됐을 수 있으므로 지우기 직전에 다시 확인한다.
        for (const key of (await findOrphans(images, now)).orphans) {
          try {
            await deleteImage(key)
            count(counts, 'deleted')
          } catch (error) {
            count(counts, 'failed')
            logger.error(SCOPE, error, { key })
          }
        }
      } catch (error) {
        count(counts, 'failed', images.length)
        logger.error(SCOPE, error, { after: images[0]!.key })
      }
      lease.cursor = DELETE + images.at(-1)!.key
      if (!(await save())) return
    }
  }
  await finishPass(DELETE_ORPHANS_TASK, lease, clock)
}

/**
 * 한 번만 하는 두 정리를 순서대로 이어서 한다. 끝난 작업과 다른 프로세스가 하고 있는 작업은 건너뛴다.
 * `now`는 객체의 나이를 재는 기준이다. 예외를 던지지 않는다(다음 실행이 cursor부터 이어서 한다).
 */
export async function runStoredImageMaintenance(now: Date): Promise<void> {
  if (!isProductionDeployment()) return

  // 오래 도는 작업이라 임대 시각은 시작한 뒤 흐른 시간만큼 나아간 시계로 잰다.
  const startedAt = Date.now()
  const clock = () => new Date(now.getTime() + Date.now() - startedAt)
  for (const task of [deleteOrphanProfileImages, stripStoredMetadata]) {
    try {
      await task(now, clock)
    } catch (error) {
      logger.error(SCOPE, error)
    }
  }
}
