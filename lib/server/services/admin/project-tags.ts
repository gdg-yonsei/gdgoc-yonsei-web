import 'server-only'

import { eq, gt, sql } from 'drizzle-orm'
import { db } from '@/db'
import { guard, isGuardFailure, runBatch, type Statement } from '@/db/batch'
import { projectsToTags } from '@/db/schema/projects-to-tags'
import { tags } from '@/db/schema/tags'

export async function getTagNames(): Promise<string[]> {
  const rows = await db.select({ name: tags.name }).from(tags)
  // SQLite의 글자 순서는 바이트 순이라 대문자가 모두 앞에 온다. 사람이 읽는 순서로 여기서 정렬한다.
  return rows.map((row) => row.name).sort((a, b) => a.localeCompare(b, 'en'))
}

const keyOf = (name: string) => name.toLowerCase()

const MAX_ATTEMPTS = 5

/**
 * 프로젝트의 태그를 `names`로 맞추는 문장들. names는 중복 제거·검증된 목록이어야 한다.
 * 태그는 대소문자를 구분하지 않고 재사용한다("next.js"는 "Next.js"를 쓴다). 저장 뒤 어느 프로젝트도 쓰지 않게 된
 * 태그는 함께 지운다. 태그 표는 모든 프로젝트 폼이 통째로 읽으므로, 저장할 때마다 새 이름을 넣는 방법으로 끝없이
 * 키울 수 없게 한다.
 *
 * 미리 읽는 것은 SQLite의 lower()가 ASCII만 바꾸기 때문이다("CAFÉ"와 "Café"가 같은 태그인지 batch 안에서는 알 수
 * 없다). 읽은 뒤에 다른 저장이 태그를 만들었으면 `guard`가 batch를 되돌린다. ID는 다시 쓰이지 않으므로 새 태그의 ID는
 * 언제나 더 크다. 지워진 태그는 batch 안에서 다시 만들어 이름으로 찾아 연결한다.
 */
function projectTagStatements(
  projectId: string,
  names: readonly string[],
  stored: readonly { id: number; name: string }[]
): Statement[] {
  const storedByKey = new Map(
    stored.map(({ name }) => [keyOf(name), name] as const)
  )
  const wanted = sql`json_each(${JSON.stringify(
    names.map((name) => storedByKey.get(keyOf(name)) ?? name)
  )}) as wanted`

  return [
    guard(noTagsAfter(lastId(stored))),
    db.insert(tags).select(
      sql`select null, wanted.value from ${wanted}
          where not exists (select 1 from ${tags} where lower(${tags.name}) = lower(wanted.value))`
    ),
    db.delete(projectsToTags).where(eq(projectsToTags.projectId, projectId)),
    db.insert(projectsToTags).select(
      sql`select ${sql.param(projectId, projectsToTags.projectId)}, (
          select ${tags.id} from ${tags} where lower(${tags.name}) = lower(wanted.value)
          order by ${tags.name} = wanted.value desc, ${tags.id} limit 1
        ) from ${wanted} where true`
    ),
    db
      .delete(tags)
      .where(
        sql`not exists (select 1 from ${projectsToTags} where ${projectsToTags.tagId} = ${tags.id})`
      ),
  ]
}

const lastId = (stored: readonly { id: number }[]) =>
  Math.max(0, ...stored.map(({ id }) => id))

const noTagsAfter = (id: number) =>
  sql`not exists (select 1 from ${tags} where ${tags.id} > ${id})`

/**
 * `statements`와 프로젝트의 태그를 한 batch로 저장한다. 그 사이 다른 저장이 태그를 만들었으면 태그를 다시 읽고 처음부터
 * 한다. `statements`에 든 `guard`가 막았으면 그 오류를 그대로 던진다.
 */
export async function saveWithProjectTags(
  projectId: string,
  names: readonly string[],
  statements: readonly Statement[]
): Promise<void> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const stored = await db.select({ id: tags.id, name: tags.name }).from(tags)
    try {
      await runBatch([
        ...statements,
        ...projectTagStatements(projectId, names, stored),
      ])
      return
    } catch (error) {
      if (!isGuardFailure(error)) throw error
      if ((await db.$count(tags, gt(tags.id, lastId(stored)))) === 0) {
        throw error
      }
    }
  }
  throw new Error('Tags kept changing while a project was being saved')
}
