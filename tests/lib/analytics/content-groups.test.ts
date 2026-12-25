// @vitest-environment node
/** 화면(정규식)과 집계(SQLite GLOB)가 같은 경로를 같은 그룹으로 묶는지 로컬 D1에서 확인한다. */
import { sql } from 'drizzle-orm'
import { expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import { getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import { CONTENT_GROUPS, contentGroupOf } from '@/lib/analytics/content-groups'
import { contentGroupSql } from '@/lib/server/analytics/queries/sql'

it('groups every path the same way in SQL and in code', async () => {
  const { db } = await getTestDb()
  const locales = ['/ko', '/en', '/fr', '/KO', '/kor', '', 'ko', '/e']
  const parts = [
    '',
    '/',
    '//',
    '/a',
    '/25-26',
    '/x/y',
    '/한글',
    '/*',
    '/?',
    '/[a]',
    '/%_',
    `/${'long-'.repeat(20)}`,
  ]
  const sections = [
    '',
    '/session',
    '/sessions',
    '/Session',
    '/project',
    '/member',
    '/calendar',
    '/privacy-policy',
    '/terms-of-service',
    '/about',
  ]
  const paths = locales.flatMap((locale) =>
    sections.flatMap((section) =>
      parts.flatMap((first) =>
        parts.map((second) => `${locale}${section}${first}${second}`)
      )
    )
  )

  const rows = await db.all<{ path: string; grouped: string }>(sql`
    select value as path, ${contentGroupSql(sql`value`)} as grouped
    from json_each(${JSON.stringify(paths)})`)

  expect(rows).toHaveLength(paths.length)
  expect(
    rows.filter(({ path, grouped }) => grouped !== contentGroupOf(path))
  ).toEqual([])
  expect(new Set(rows.map(({ grouped }) => grouped))).toEqual(
    new Set(CONTENT_GROUPS)
  )
})
