// @vitest-environment node
/** 파트 구성원 저장을 로컬 D1에서 확인한다. 소속이 기수 접근 권한을 정하므로 오래된 목록이 다시 들어가면 안 된다. */
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { users } from '@/db/schema/users'
import { usersToParts } from '@/db/schema/users-to-parts'
import {
  emptyTables,
  getTestDb,
  interleave,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
vi.mock('@/lib/server/cache', () => ({ invalidatePartPublicCache: vi.fn() }))

import {
  createPart,
  getPartDetail,
  partToInput,
  updatePart,
} from '@/lib/server/services/admin/parts'
import type { Actor } from '@/lib/server/services/admin/types'

const { db } = await getTestDb()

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

beforeEach(async () => {
  await emptyTables()
  await db.insert(users).values(
    ['lead', 'core', 'removed', 'member'].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
      role: id === 'lead' ? 'LEAD' : id === 'core' ? 'CORE' : 'MEMBER',
    })) as (typeof users.$inferInsert)[]
  )
  const [generation] = await db
    .insert(generations)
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

  it('checks access again at the moment it saves', async () => {
    const input = await openForm(core)
    // 권한 확인을 통과한 뒤, 저장하기 직전에 요청자가 기수에서 빠진다.
    interleave(/update "parts"/, () =>
      db
        .delete(usersToParts)
        .where(
          and(
            eq(usersToParts.userId, 'core'),
            eq(usersToParts.partId, otherPartId)
          )
        )
    )

    await expect(
      updatePart(core, partId, { ...input, name: 'Taken over' })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(takePendingInterleave()).toBe(false)
    const [part] = await db.select().from(parts).where(eq(parts.id, partId))
    expect(part?.name).toBe('Web')
    expect(await memberIds()).toEqual(['member', 'removed'])
  })

  it('refuses a save when another one lands just before it', async () => {
    const input = await openForm(core)
    interleave(/update "parts"/, async () => {
      // 밀리초까지 같은 시각에 저장되면 버전이 같아지므로 시각을 앞당겨 둔다.
      await db
        .update(parts)
        .set({ name: 'Theirs', updatedAt: new Date('2030-01-01') })
        .where(eq(parts.id, partId))
      await db.delete(usersToParts).where(eq(usersToParts.userId, 'removed'))
    })

    await expect(
      updatePart(core, partId, { ...input, name: 'Mine' })
    ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(takePendingInterleave()).toBe(false)
    const [part] = await db.select().from(parts).where(eq(parts.id, partId))
    expect(part?.name).toBe('Theirs')
    expect(await memberIds()).toEqual(['member'])
  })

  it('answers NOT_FOUND when the part is deleted just before it saves', async () => {
    const input = await openForm(lead)
    interleave(/update "parts"/, () =>
      db.delete(parts).where(eq(parts.id, partId))
    )

    await expect(updatePart(lead, partId, input)).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('creates a part together with more members than one statement can bind', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `many-${i}`)
    for (const id of ids) {
      await db
        .insert(users)
        .values({ id, name: id, email: `${id}@example.com`, role: 'MEMBER' })
    }
    const created = await createPart(lead, {
      name: 'Big',
      description: null,
      generationId: 1,
      membersList: ids,
      doubleBoardMembersList: ['member'],
    })
    if (!created.ok) throw new Error(created.message)
    expect(created.data.id).toBeGreaterThan(otherPartId)
    expect(await memberIds(created.data.id)).toEqual([...ids, 'member'].sort())
  })
})
