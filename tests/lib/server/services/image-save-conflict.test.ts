/**
 * 새 이미지를 확인하고 복사하는 동안 다른 사람이 같은 글을 저장하는 경우를 실제 Postgres에서 확인한다.
 * 그 저장이 뺀 이미지는 버킷에서 지워지므로, 늦은 저장이 그 이미지를 다시 가리키게 두면 안 된다.
 */
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { users } from '@/db/schema/users'
import { getGymsTestDb } from '@/tests/helpers/gyms-test-db'
import { fakeR2, putObject } from '@/tests/helpers/fake-r2'

vi.mock('@/db', async () => ({ db: (await getGymsTestDb()).db }))
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))
vi.mock('@/lib/server/storage/r2', async () => ({
  ...(await import('@/tests/helpers/fake-r2')).fakeR2,
  deleteRemovedImages: vi.fn(async () => undefined),
}))
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  updateTag: vi.fn(),
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}))

import { updateProject } from '@/lib/server/services/admin/projects'
import { updateSession } from '@/lib/server/services/admin/sessions'
import type { Actor } from '@/lib/server/services/admin/types'

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
])
const url = (key: string) => `https://cdn.example/${key}`
const id = () => crypto.randomUUID()

let lead: Actor
let generationId = 0

beforeAll(async () => {
  await getGymsTestDb()
}, 60_000)

beforeEach(async () => {
  const { db, client } = await getGymsTestDb()
  await client.exec(
    'TRUNCATE "user", generations, parts RESTART IDENTITY CASCADE'
  )
  const [user] = await db
    .insert(users)
    .values({ name: 'Lead', email: `${id()}@example.com`, role: 'LEAD' })
    .returning({ id: users.id })
  lead = { userId: user!.id, role: 'LEAD', scopes: 'session', via: 'web' }
  const [generation] = await db
    .insert(generations)
    .values({ name: '1st', startDate: '2026-01-01' })
    .returning({ id: generations.id })
  generationId = generation!.id
})

/** 이미지를 복사하는 사이에 한 번 실행할 일을 끼운다. */
function whileCopying(run: () => Promise<unknown>) {
  const copy = fakeR2.copyImage.getMockImplementation()!
  fakeR2.copyImage.mockImplementationOnce(async (...args) => {
    await run()
    return copy(...args)
  })
}

function upload(prefix: 'projects' | 'sessions') {
  const key = `${prefix}/${id()}.png`
  putObject(key, PNG, { contentType: 'image/png' })
  return url(key)
}

describe('saving images while someone else saves the same row', () => {
  it('refuses a project save that would bring back a removed image', async () => {
    const { db } = await getGymsTestDb()
    const kept = upload('projects')
    const [project] = await db
      .insert(projects)
      .values({
        name: 'P',
        nameKo: 'P',
        description: 'd',
        descriptionKo: 'd',
        content: 'before',
        contentKo: 'before',
        mainImage: '/project-default.png',
        images: [kept],
        authorId: lead.userId,
        generationId,
      })
      .returning({ id: projects.id })
    const input = {
      name: 'P',
      nameKo: 'P',
      description: 'd',
      descriptionKo: 'd',
      content: 'late save',
      contentKo: 'late save',
      mainImage: '/project-default.png',
      contentImages: [kept, upload('projects')],
      participants: [lead.userId],
      generationId: String(generationId),
      repoUrl: null,
      demoUrl: null,
      tags: [],
    }
    whileCopying(async () => {
      await expect(
        updateProject(lead, project!.id, {
          ...input,
          content: 'first save',
          contentImages: ['/project-default.png'],
        })
      ).resolves.toMatchObject({ ok: true })
    })

    await expect(
      updateProject(lead, project!.id, input)
    ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })

    const [row] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, project!.id))
    expect(row).toMatchObject({
      content: 'first save',
      images: ['/project-default.png'],
    })

    // 다시 불러와 저장하면 된다.
    await expect(
      updateProject(lead, project!.id, {
        ...input,
        contentImages: [upload('projects')],
      })
    ).resolves.toMatchObject({ ok: true })
  })

  it('refuses a session save that would bring back a removed image', async () => {
    const { db } = await getGymsTestDb()
    const [part] = await db
      .insert(parts)
      .values({ name: 'Web', generationsId: generationId })
      .returning({ id: parts.id })
    const kept = upload('sessions')
    const [session] = await db
      .insert(sessions)
      .values({
        name: 'before',
        nameKo: 'before',
        mainImage: '/session-default.png',
        images: [kept],
        authorId: lead.userId,
        partId: part!.id,
      })
      .returning({ id: sessions.id })
    const input = {
      name: 'late save',
      nameKo: 'late save',
      description: 'd',
      descriptionKo: 'd',
      startAt: new Date('2027-01-01T10:00:00Z'),
      endAt: new Date('2027-01-01T12:00:00Z'),
      mainImage: '/session-default.png',
      contentImages: [kept, upload('sessions')],
      internalOpen: false,
      publicOpen: false,
      location: 'L',
      locationKo: 'L',
      maxCapacity: 10,
      partId: String(part!.id),
      participantId: [],
      type: 'Part Session',
      category: 'part_session',
      displayOnWebsite: false,
    }
    whileCopying(async () => {
      const first = await updateSession(lead, session!.id, {
        ...input,
        name: 'first save',
        contentImages: [],
      })
      expect(first).toMatchObject({ ok: true })
    })

    await expect(
      updateSession(lead, session!.id, input)
    ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, session!.id))
    expect(row).toMatchObject({ name: 'first save', images: [] })
  })
})
