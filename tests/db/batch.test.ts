// @vitest-environment node
import { sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { guard, inList, insertAll, isGuardFailure, runBatch } from '@/db/batch'
import { tags } from '@/db/schema/tags'
import { getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => {
  const { getTestDb } = await import('@/tests/helpers/d1-test-db')
  return { db: (await getTestDb()).db }
})

const { db } = await getTestDb()
const names = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ name: `tag-${i}` }))

beforeEach(async () => {
  await db.delete(tags)
})

describe('D1 batch tools', () => {
  it('commits every statement when the guard holds', async () => {
    await runBatch([
      guard(sql`(select count(*) from ${tags}) = 0`),
      ...insertAll(tags, names(1)),
    ])
    expect(await db.$count(tags)).toBe(1)
  })

  it.each([sql`1 = 0`, sql`null`])(
    'rolls back earlier statements when the guard fails',
    async (condition) => {
      const error: unknown = await runBatch([
        ...insertAll(tags, names(1)),
        guard(condition),
      ]).catch((reason: unknown) => reason)
      expect(isGuardFailure(error)).toBe(true)
      expect(await db.$count(tags)).toBe(0)
    }
  )

  it('does not take another failure for a guard failure', async () => {
    const error: unknown = await runBatch(
      insertAll(tags, [{ name: 'same' }, { name: 'same' }])
    ).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect(isGuardFailure(error)).toBe(false)
  })

  it('writes and reads more rows than one statement can bind', async () => {
    await runBatch(insertAll(tags, names(250)))
    const found = await db
      .select()
      .from(tags)
      .where(
        inList(
          tags.name,
          names(300).map((tag) => tag.name)
        )
      )
    expect(found).toHaveLength(250)
    expect(insertAll(tags, [])).toEqual([])
  })
})
