import 'server-only'

import { eq, sql } from 'drizzle-orm'
import { db } from '@/db'
import type { Statement } from '@/db/batch'
import { projectsToTags } from '@/db/schema/projects-to-tags'
import { tags } from '@/db/schema/tags'

export async function getTagNames(): Promise<string[]> {
  const rows = await db.select({ name: tags.name }).from(tags)
  // SQLite의 글자 순서는 바이트 순이라 대문자가 모두 앞에 온다. 사람이 읽는 순서로 여기서 정렬한다.
  return rows.map((row) => row.name).sort((a, b) => a.localeCompare(b, 'en'))
}

const keyOf = (name: string) => name.toLowerCase()

/**
 * 프로젝트의 태그를 `names`로 맞추는 문장들. 프로젝트 저장과 한 batch에 넣는다. names는 중복 제거·검증된 목록이어야 한다.
 * 태그는 대소문자를 구분하지 않고 재사용한다("next.js"는 "Next.js"를 쓴다). 저장 뒤 어느 프로젝트도 쓰지 않게 된
 * 태그는 함께 지운다. 태그 표는 모든 프로젝트 폼이 통째로 읽으므로, 저장할 때마다 새 이름을 넣는 방법으로 끝없이
 * 키울 수 없게 한다.
 *
 * 여기서 읽은 태그는 batch 전에 다른 저장이 지우거나 만들 수 있다. 그래서 ID를 넘기지 않고, 없으면 만들고 이름으로
 * 찾아 연결하는 일을 batch 안에서 한다. 미리 읽는 것은 SQLite의 lower()가 ASCII만 바꾸기 때문이다.
 */
export async function projectTagStatements(
  projectId: string,
  names: readonly string[]
): Promise<Statement[]> {
  const storedByKey = new Map(
    names.length > 0
      ? (await db.select({ name: tags.name }).from(tags)).map(
          ({ name }) => [keyOf(name), name] as const
        )
      : []
  )
  const wanted = sql`json_each(${JSON.stringify(
    names.map((name) => storedByKey.get(keyOf(name)) ?? name)
  )}) as wanted`

  return [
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
