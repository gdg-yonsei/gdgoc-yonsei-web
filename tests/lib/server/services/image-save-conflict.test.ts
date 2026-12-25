// @vitest-environment node
/**
 * 새 이미지를 확인하고 복사하는 동안 다른 사람이 같은 글을 저장하는 경우를 로컬 D1에서 확인한다.
 * 그 저장이 뺀 이미지는 버킷에서 지워지므로, 늦은 저장이 그 이미지를 다시 가리키게 두면 안 된다.
 */
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { users } from '@/db/schema/users'
import {
  emptyTables,
  getTestDb,
  interleave,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'
import { fakeR2, putObject } from '@/tests/helpers/fake-r2'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))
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
  await getTestDb()
}, 60_000)

beforeEach(async () => {
  const { db } = await getTestDb()
  await emptyTables()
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

/** 프로젝트와 세션 하나씩. 본문은 저장이 반영됐는지 보는 값이다. */
async function addRows() {
  const { db } = await getTestDb()
  const [part] = await db
    .insert(parts)
    .values({ name: 'Web', generationsId: generationId })
    .returning({ id: parts.id })
  const [project] = await db
    .insert(projects)
    .values({ name: 'before', authorId: lead.userId, generationId })
    .returning({ id: projects.id })
  const [session] = await db
    .insert(sessions)
    .values({
      name: 'before',
      nameKo: 'before',
      authorId: lead.userId,
      partId: part!.id,
    })
    .returning({ id: sessions.id })
  return {
    db,
    partId: part!.id,
    projectId: project!.id,
    sessionId: session!.id,
  }
}

const projectInput = () => ({
  name: 'late save',
  nameKo: 'late save',
  description: 'd',
  descriptionKo: 'd',
  content: 'c',
  contentKo: 'c',
  mainImage: '/project-default.png',
  contentImages: ['/project-default.png'],
  participants: [lead.userId],
  generationId: String(generationId),
  repoUrl: null,
  demoUrl: null,
  tags: ['React'],
})
const sessionInput = (partId: number) => ({
  name: 'late save',
  nameKo: 'late save',
  description: 'd',
  descriptionKo: 'd',
  startAt: new Date('2027-01-01T10:00:00Z'),
  endAt: new Date('2027-01-01T12:00:00Z'),
  mainImage: '/session-default.png',
  contentImages: [],
  internalOpen: false,
  publicOpen: false,
  location: 'L',
  locationKo: 'L',
  maxCapacity: 10,
  partId: String(partId),
  participantId: [lead.userId],
  type: 'Part Session',
  category: 'part_session',
  displayOnWebsite: false,
})

describe('a competing write that lands right before the save', () => {
  it.each(['changed', 'deleted'] as const)(
    'rolls the project save back when the row was %s',
    async (change) => {
      const { db, projectId } = await addRows()
      const target = eq(projects.id, projectId)
      interleave(/update "projects"/, () =>
        change === 'deleted'
          ? db.delete(projects).where(target)
          : db
              .update(projects)
              .set({ images: [url('projects/theirs.png')] })
              .where(target)
      )

      await expect(
        updateProject(lead, projectId, projectInput())
      ).resolves.toMatchObject({
        ok: false,
        code: change === 'deleted' ? 'NOT_FOUND' : 'CONFLICT',
      })

      expect(takePendingInterleave()).toBe(false)
      const stored = await db.query.projects.findMany({
        with: { usersToProjects: true, projectsToTags: true },
      })
      expect(stored).toMatchObject(
        change === 'deleted'
          ? []
          : [{ name: 'before', usersToProjects: [], projectsToTags: [] }]
      )
      expect(await db.query.tags.findMany()).toEqual([])
    }
  )

  it.each(['changed', 'deleted'] as const)(
    'rolls the session save back when the row was %s',
    async (change) => {
      const { db, partId, sessionId } = await addRows()
      const target = eq(sessions.id, sessionId)
      interleave(/update "sessions"/, () =>
        change === 'deleted'
          ? db.delete(sessions).where(target)
          : db
              .update(sessions)
              .set({ mainImage: url('sessions/theirs.png') })
              .where(target)
      )

      await expect(
        updateSession(lead, sessionId, sessionInput(partId))
      ).resolves.toMatchObject({
        ok: false,
        code: change === 'deleted' ? 'NOT_FOUND' : 'CONFLICT',
      })

      expect(takePendingInterleave()).toBe(false)
      const stored = await db.query.sessions.findMany({
        with: { userToSession: true },
      })
      expect(stored).toMatchObject(
        change === 'deleted' ? [] : [{ name: 'before', userToSession: [] }]
      )
    }
  )

  it('saves when nothing changed, with the participants and tags', async () => {
    const { db, partId, projectId, sessionId } = await addRows()

    await expect(
      updateProject(lead, projectId, projectInput())
    ).resolves.toMatchObject({ ok: true })
    await expect(
      updateSession(lead, sessionId, sessionInput(partId))
    ).resolves.toMatchObject({ ok: true })

    expect(
      await db.query.projects.findFirst({
        with: {
          usersToProjects: true,
          projectsToTags: { with: { tag: true } },
        },
      })
    ).toMatchObject({
      name: 'late save',
      usersToProjects: [{ userId: lead.userId }],
      projectsToTags: [{ tag: { name: 'React' } }],
    })
    expect(
      await db.query.sessions.findFirst({ with: { userToSession: true } })
    ).toMatchObject({
      name: 'late save',
      userToSession: [{ userId: lead.userId }],
    })
  })
  // Postgres의 uuid는 대소문자를 가리지 않았다. 대문자로 온 ID도 같은 행을 저장한다.
  it('saves when the ID comes in upper case', async () => {
    const { db, partId, projectId, sessionId } = await addRows()

    await expect(
      updateProject(lead, projectId.toUpperCase(), projectInput())
    ).resolves.toMatchObject({ ok: true })
    await expect(
      updateSession(lead, sessionId.toUpperCase(), sessionInput(partId))
    ).resolves.toMatchObject({ ok: true })

    expect(await db.query.projects.findFirst()).toMatchObject({
      id: projectId,
      name: 'late save',
    })
    expect(await db.query.sessions.findFirst()).toMatchObject({
      id: sessionId,
      name: 'late save',
    })
  })
})

describe('saving images while someone else saves the same row', () => {
  it('refuses a project save that would bring back a removed image', async () => {
    const { db } = await getTestDb()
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
    const { db } = await getTestDb()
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
