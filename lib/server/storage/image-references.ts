// R2 객체를 지우기 전에 다른 행이 같은 객체를 쓰는지 확인한다.
// 이미지 URL은 공개돼 있어 누구나 자기 항목에 남의 URL을 적을 수 있다. 참조 확인 없이
// "이 항목에서 빠진 이미지"를 지우면 그 방법으로 남의 이미지를 지울 수 있다.
import 'server-only'

import { sql } from 'drizzle-orm'
import { db } from '@/db'
import { announcements } from '@/db/schema/announcements'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { users } from '@/db/schema/users'
import { logger } from '@/lib/server/logger'

/**
 * 주어진 객체 키 가운데 저장된 행이 아직 참조하는 키를 돌려준다. 조회에 실패하면 예외를 던진다.
 * DB 변경을 커밋한 뒤에 불러야 방금 뺀 참조가 결과에 섞이지 않는다.
 *
 * 저장된 값은 공개 URL, 쿼리가 붙은 URL, 키만 있는 옛 형식이 섞여 있을 수 있어 키가 포함된
 * 값을 모두 참조로 본다. 키는 `접두사/UUID.확장자`라 우연히 겹치지 않는다. 이미지 열뿐 아니라
 * 사람이 쓴 글과 링크가 들어가는 열도 모두 본다: Markdown 본문(프로젝트 content, 세션 description),
 * 요약, 링크, 파트 설명, 공지 본문. 이미지 주소를 적을 수 있는 열을 스키마에 더하면 여기에도 더해야 한다.
 * 빠뜨리면 업로드 정리가 쓰고 있는 이미지를 지운다.
 *
 * 키 목록은 VALUES 표로 넘겨 한 번에 조회한다. 키마다 조회를 보내면 이미지를 많이 뺀 수정 한 번이
 * 전체 표 읽기 수백 개를 동시에 실행해 DB 연결을 모두 차지한다.
 */
export async function findReferencedImageKeysOrThrow(
  objectKeys: readonly string[]
): Promise<ReadonlySet<string>> {
  const keys = [...new Set(objectKeys)]
  if (keys.length === 0) return new Set()

  const removed = sql`(values ${sql.join(
    keys.map((key) => sql`(${key}::text)`),
    sql`, `
  )}) as removed(key)`

  const referenced = await db
    .select({ key: sql<string>`removed.key` })
    .from(removed)
    .where(
      sql`exists (
        select 1 from ${projects}
        where strpos(${projects.mainImage}, removed.key) > 0
          or strpos(${projects.images}::text, removed.key) > 0
          or strpos(${projects.content}, removed.key) > 0
          or strpos(${projects.contentKo}, removed.key) > 0
          or strpos(${projects.description}, removed.key) > 0
          or strpos(${projects.descriptionKo}, removed.key) > 0
          or strpos(${projects.repoUrl}, removed.key) > 0
          or strpos(${projects.demoUrl}, removed.key) > 0
      ) or exists (
        select 1 from ${sessions}
        where strpos(${sessions.mainImage}, removed.key) > 0
          or strpos(${sessions.images}::text, removed.key) > 0
          or strpos(${sessions.description}, removed.key) > 0
          or strpos(${sessions.descriptionKo}, removed.key) > 0
      ) or exists (
        select 1 from ${users}
        where strpos(${users.image}, removed.key) > 0
      ) or exists (
        select 1 from ${parts}
        where strpos(${parts.description}, removed.key) > 0
      ) or exists (
        select 1 from ${announcements}
        where strpos(${announcements.body}, removed.key) > 0
      )`
    )
  return new Set(referenced.map((row) => row.key))
}

/**
 * `findReferencedImageKeysOrThrow`와 같지만, 확인에 실패하면 모든 키를 참조 중으로 보고(삭제하지 않게)
 * 로그를 남긴다. 실패를 "쓰이고 있다"로 기록해 두면 안 되는 호출부는 던지는 쪽을 쓴다.
 */
export async function findReferencedImageKeys(
  objectKeys: readonly string[]
): Promise<ReadonlySet<string>> {
  try {
    return await findReferencedImageKeysOrThrow(objectKeys)
  } catch (error) {
    logger.error('r2.image-references', error, {
      imageKeyCount: new Set(objectKeys).size,
    })
    return new Set(objectKeys)
  }
}
