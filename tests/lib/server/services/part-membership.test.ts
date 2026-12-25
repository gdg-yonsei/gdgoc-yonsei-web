/** 파트 구성원 저장을 실제 Postgres에서 확인한다. 소속이 기수 접근 권한을 정하므로 오래된 목록이 다시 들어가면 안 된다. */
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as generationsSchema from '@/db/schema/generations'
import * as partsSchema from '@/db/schema/parts'
import * as usersSchema from '@/db/schema/users'
import * as usersToPartsSchema from '@/db/schema/users-to-parts'
import { getAuthTestDb } from '@/tests/helpers/auth-test-db'

const holder = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('@/db', () => ({
  get db() {
    return holder.db
  },
}))
vi.mock('@/lib/server/cache', () => ({ invalidatePartPublicCache: vi.fn() }))

import {
  getPartDetail,
  partToInput,
  updatePart,
} from '@/lib/server/services/admin/parts'
import type { Actor } from '@/lib/server/services/admin/types'

const schema = {
  ...generationsSchema,
  ...partsSchema,
  ...usersSchema,
  ...usersToPartsSchema,
}
const { parts } = partsSchema
const { users } = usersSchema
const { usersToParts } = usersToPartsSchema

type TestDb = ReturnType<typeof drizzle<typeof schema>>
let db: TestDb

const lead: Actor = {
  userId: 'lead',
  role: 'LEAD',
  scopes: 'session',
  via: 'web',
}
const core: Actor = { ...lead, userId: 'core', role: 'CORE' }

let partId = 0
let otherPartId = 0

async function memberIds(id = partId) {
  const rows = await db
    .select({ userId: usersToParts.userId })
    .from(usersToParts)
    .where(eq(usersToParts.partId, id))
  return rows.map((row) => row.userId).sort()
}

/** 지금 저장된 파트를 수정 폼처럼 읽는다. */
async function openForm(actor: Actor) {
  const detail = await getPartDetail(actor, partId)
  if (!detail.ok) throw new Error(detail.message)
  return partToInput(detail.data)
}

beforeAll(async () => {
  const { client } = await getAuthTestDb()
  db = drizzle(client, { schema })
  holder.db = db
}, 60_000)

beforeEach(async () => {
  await db.execute(
    'TRUNCATE "user", parts, generations, users_to_parts RESTART IDENTITY CASCADE'
  )
  await db.insert(users).values(
    ['lead', 'core', 'removed', 'member'].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
      role: id === 'lead' ? 'LEAD' : id === 'core' ? 'CORE' : 'MEMBER',
    })) as (typeof users.$inferInsert)[]
  )
  const [generation] = await db
    .insert(generationsSchema.generations)
    .values({ name: '9th', startDate: '2026-01-01' })
    .returning()
  const created = await db
    .insert(parts)
    .values([
      { name: 'Web', generationsId: generation!.id },
      { name: 'Organizer', generationsId: generation!.id },
    ])
    .returning()
  partId = created[0]!.id
  otherPartId = created[1]!.id
  await db.insert(usersToParts).values([
    { userId: 'removed', partId, userType: 'Primary' },
    { userId: 'member', partId, userType: 'Primary' },
    { userId: 'core', partId: otherPartId, userType: 'Core' },
  ])
})

describe('saving part members', () => {
  it('does not put a removed member back from a form that was opened earlier', async () => {
    const stale = await openForm(core)
    const removal = await updatePart(lead, partId, {
      ...(await openForm(lead)),
      membersList: ['member'],
    })
    expect(removal.ok).toBe(true)

    await expect(
      updatePart(core, partId, { ...stale, name: 'Frontend' })
    ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(await memberIds()).toEqual(['member'])
  })

  it('refuses a save that does not say which version it was made from', async () => {
    const { version, ...input } = await openForm(core)
    expect(version).toEqual(expect.any(String))

    await expect(updatePart(core, partId, input)).resolves.toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
  })

  it('saves consecutive edits when each starts from the current version', async () => {
    for (const name of ['First', 'Second']) {
      await expect(
        updatePart(core, partId, { ...(await openForm(core)), name })
      ).resolves.toEqual({ ok: true, data: { id: partId } })
    }
    expect(await memberIds()).toEqual(['member', 'removed'])
  })

  it('checks access again once the part is locked', async () => {
    const input = await openForm(core)
    const transaction = db.transaction.bind(db)
    // 권한 확인을 통과한 뒤, 저장하기 직전에 요청자가 기수에서 빠진다.
    vi.spyOn(db, 'transaction').mockImplementationOnce((async (
      work: Parameters<typeof transaction>[0]
    ) => {
      await db
        .delete(usersToParts)
        .where(
          and(
            eq(usersToParts.userId, 'core'),
            eq(usersToParts.partId, otherPartId)
          )
        )
      return transaction(work)
    }) as typeof db.transaction)

    await expect(
      updatePart(core, partId, { ...input, name: 'Taken over' })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    const [part] = await db.select().from(parts).where(eq(parts.id, partId))
    expect(part?.name).toBe('Web')
  })
})
