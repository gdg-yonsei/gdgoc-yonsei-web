import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findProject, canAccessGeneration, dbUpdate, dbDelete, dbInsert } =
  vi.hoisted(() => ({
    findProject: vi.fn(),
    canAccessGeneration: vi.fn(),
    dbUpdate: vi.fn(),
    dbDelete: vi.fn(),
    dbInsert: vi.fn(),
  }))

vi.mock('@/db', () => ({
  db: {
    query: { projects: { findFirst: findProject } },
    update: dbUpdate,
    delete: dbDelete,
    insert: dbInsert,
  },
}))

vi.mock('@/lib/server/services/admin/authorize', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/services/admin/authorize')
  >()),
  canAccessGeneration,
}))

vi.mock('@/lib/server/cache', () => ({
  invalidateProjectPublicCache: vi.fn(),
}))
const r2 = vi.hoisted(() => ({
  headImage: vi.fn(),
  readImageHead: vi.fn(),
  copyImage: vi.fn(),
}))
// 저장 확인은 업로드 기록의 만료를 미루고 복사본을 기록한다. 기록과 정리는 upload-lifecycle.test.ts와
// image-copy-on-save.test.ts가 실제 DB로 검증한다.
vi.mock('@/lib/server/uploads/upload-records', () => ({
  holdUploadsForSave: vi.fn(async () => []),
  recordImageCopies: vi.fn(async () => undefined),
}))
vi.mock('@/lib/server/storage/r2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/storage/r2')>()),
  ...r2,
}))

import {
  PROJECT_WRITES_PER_HOUR,
  createProject,
  deleteProject,
  updateProject,
} from '@/lib/server/services/admin/projects'
import type { Actor } from '@/lib/server/services/admin/types'

const PID = '00000000-0000-4000-8000-000000000000'
const member: Actor = {
  userId: 'me',
  role: 'MEMBER',
  scopes: ['gyms:read', 'gyms:write', 'gyms:admin'],
  via: 'mcp',
}

const validProject = {
  name: 'Project',
  nameKo: '프로젝트',
  description: 'desc',
  descriptionKo: '설명',
  content: 'content',
  contentKo: '내용',
  mainImage: 'https://cdn.example/projects/a.png',
  contentImages: ['https://cdn.example/projects/b.png'],
  participants: ['me'],
  generationId: '7',
  repoUrl: null,
  demoUrl: null,
  tags: [],
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

beforeEach(() => {
  vi.clearAllMocks()
  canAccessGeneration.mockResolvedValue(true)
  r2.headImage.mockResolvedValue({ ContentLength: 100, ETag: '"e"' })
  r2.readImageHead.mockResolvedValue(PNG)
})

describe('projects service', () => {
  it('forbids MEMBER from updating a project owned by someone else', async () => {
    findProject.mockResolvedValue({
      id: PID,
      authorId: 'other',
      generationId: 1,
    })
    await expect(
      updateProject(member, PID, validProject)
    ).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('forbids MEMBER from deleting even their own project', async () => {
    findProject.mockResolvedValue({ id: PID, authorId: 'me', generationId: 1 })
    await expect(deleteProject(member, PID)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(dbDelete).not.toHaveBeenCalled()
  })

  it('forbids creating a project in an inaccessible generation', async () => {
    canAccessGeneration.mockResolvedValue(false)
    await expect(createProject(member, validProject)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(canAccessGeneration).toHaveBeenCalledWith(member, 7)
    expect(dbInsert).not.toHaveBeenCalled()
  })

  it('returns VALIDATION with field errors for bad input', async () => {
    const result = await createProject(member, {
      ...validProject,
      participants: [],
    })
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(result.ok ? {} : result.fieldErrors).toHaveProperty('participants')
  })

  it('returns NOT_FOUND for an unknown project', async () => {
    findProject.mockResolvedValue(undefined)
    await expect(
      updateProject(member, PID, validProject)
    ).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('refuses to store images that were not uploaded through GYMS', async () => {
    for (const images of [
      { mainImage: 'https://tracker.example/pixel.png' },
      { contentImages: ['https://cdn.example/sessions/other-kind.png'] },
      { contentImages: ['https://cdn.example/projects/b.png?v=2'] },
    ]) {
      await expect(
        createProject(member, { ...validProject, ...images })
      ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    }
    expect(dbInsert).not.toHaveBeenCalled()
  })

  it('refuses to store an upload URL whose object is not an image', async () => {
    // 브라우저가 R2로 바로 올리므로 URL 모양이 맞아도 내용은 이미지가 아닐 수 있다.
    r2.readImageHead.mockResolvedValue(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))
    await expect(createProject(member, validProject)).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })

    findProject.mockResolvedValue({
      id: PID,
      authorId: 'me',
      generationId: 7,
      mainImage: '/project-default.png',
      images: [],
    })
    await expect(
      updateProject(member, PID, validProject)
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })

    expect(dbInsert).not.toHaveBeenCalled()
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('refuses to store a made-up upload URL with no object behind it', async () => {
    r2.headImage.mockRejectedValue(
      Object.assign(new Error('NotFound'), { name: 'NotFound' })
    )
    await expect(createProject(member, validProject)).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(dbInsert).not.toHaveBeenCalled()
  })

  it('lets an update keep images already on the row but not add foreign ones', async () => {
    findProject.mockResolvedValue({
      id: PID,
      authorId: 'me',
      generationId: 7,
      mainImage: '/project-default.png',
      images: ['legacy/key.png'],
    })

    // 새로 들어온 외부 주소는 거절한다.
    await expect(
      updateProject(member, PID, {
        ...validProject,
        mainImage: '/project-default.png',
        contentImages: ['legacy/key.png', 'https://evil.example/x.png'],
      })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('denies an author outside the generation the same way for an unknown role rule', async () => {
    // ALUMNUS에게는 프로젝트 수정 규칙이 없어 조회 전에 거부된다(ID 존재 여부를 알 수 없다).
    const alumnus: Actor = { ...member, role: 'ALUMNUS' }
    await expect(
      updateProject(alumnus, PID, validProject)
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(findProject).not.toHaveBeenCalled()
  })

  it('limits how many projects one user writes per hour', async () => {
    // 스크립트로 프로젝트를 끝없이 만들거나 고쳐 공개 목록과 DB를 채울 수 없어야 한다.
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const scripted: Actor = { ...member, userId: 'scripted' }
    // 같은 업로드를 되풀이해 저장하면 복사 한도에 먼저 걸리므로 정적 이미지를 쓴다.
    const project = {
      ...validProject,
      mainImage: '/project-default.png',
      contentImages: ['/project-default.png'],
    }
    findProject.mockResolvedValue({
      id: PID,
      authorId: 'scripted',
      generationId: 7,
      mainImage: project.mainImage,
      images: project.contentImages,
    })

    // 이 테스트의 DB는 쓰기를 받지 않아 저장은 실패하지만, 시도한 횟수는 센다.
    for (let attempt = 0; attempt < PROJECT_WRITES_PER_HOUR; attempt++) {
      const result =
        attempt % 2 === 0
          ? await createProject(scripted, project)
          : await updateProject(scripted, PID, project)
      expect(result).not.toMatchObject({ code: 'RATE_LIMITED' })
    }

    await expect(createProject(scripted, project)).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    })
    await expect(updateProject(scripted, PID, project)).resolves.toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
    })

    // 다른 사용자의 한도는 따로다.
    await expect(createProject(member, project)).resolves.not.toMatchObject({
      code: 'RATE_LIMITED',
    })
  })

  it('does not limit a LEAD, who may tidy up many projects at once', async () => {
    const lead: Actor = { ...member, userId: 'lead', role: 'LEAD' }
    for (let attempt = 0; attempt <= PROJECT_WRITES_PER_HOUR; attempt++) {
      await expect(
        createProject(lead, {
          ...validProject,
          mainImage: '/project-default.png',
          contentImages: ['/project-default.png'],
        })
      ).resolves.not.toMatchObject({ code: 'RATE_LIMITED' })
    }
  })
})
