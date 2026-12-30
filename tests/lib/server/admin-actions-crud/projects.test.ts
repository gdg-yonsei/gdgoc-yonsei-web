import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockHandlePermission = vi.fn()
const mockGetUserRole = vi.fn()
const mockInvalidateProjectPublicCache = vi.fn()
const mockRedirect = vi.fn()
const mockForbidden = vi.fn(() => 'FORBIDDEN')

const mockInsert = vi.fn()
const mockUpdate = vi.fn()
const mockDelete = vi.fn()
const mockSelect = vi.fn()
const mockR2Send = vi.fn()
const mockDeleteR2Images = vi.fn()

const mockUpdateWhere = vi.fn()
const mockUpdateSet = vi.fn()
const mockDeleteWhere = vi.fn()
const mockSelectLimit = vi.fn()
const mockSelectWhere = vi.fn()
const mockSelectFrom = vi.fn()
const mockResolveAdminGenerationScope = vi.fn()

const mockQuery = {
  projects: {
    findFirst: vi.fn(),
  },
}

const mockGetGenerationNameById = vi.fn()
const mockGetProjectCacheContext = vi.fn()

vi.mock('@/auth', () => ({
  getAuthSession: mockAuth,
}))

vi.mock('@/lib/server/fetcher/admin/get-user-role', () => ({
  getUserRole: mockGetUserRole,
}))

vi.mock('@/lib/server/permission/has-permission', () => ({
  hasPermission: mockHandlePermission,
}))

vi.mock('@/lib/server/cache', () => ({
  invalidateProjectPublicCache: mockInvalidateProjectPublicCache,
  invalidateGenerationPublicCache: vi.fn(),
  invalidateMemberPublicCache: vi.fn(),
  invalidatePartPublicCache: vi.fn(),
  invalidateSessionPublicCache: vi.fn(),
}))

vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNameById: mockGetGenerationNameById,
  getProjectCacheContext: mockGetProjectCacheContext,
  getGenerationNameForPartId: vi.fn(),
  getSessionCacheContext: vi.fn(),
}))

vi.mock('@/lib/server/admin-generation-scope', () => ({
  resolveAdminGenerationScope: mockResolveAdminGenerationScope,
}))

vi.mock('@/lib/admin-i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-i18n/server')>()),
  getAdminLocale: async () => 'en',
}))

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  forbidden: mockForbidden,
}))

vi.mock('@/db', () => ({
  db: {
    insert: mockInsert,
    update: mockUpdate,
    delete: mockDelete,
    select: mockSelect,
    query: mockQuery,
    batch: async (statements: unknown[]) => Promise.all(statements),
  },
}))

// 태그를 맞추는 문장은 services/project-tags.test.ts가 D1로 검증한다.
vi.mock('@/lib/server/services/admin/project-tags', () => ({
  saveWithProjectTags: vi.fn(
    async (_id: string, _tags: string[], statements: unknown[]) =>
      Promise.all(statements)
  ),
}))

// 새 이미지의 R2 객체 확인은 services/image-verify.test.ts가 검증한다. 여기서는 통과시킨다.
vi.mock('@/lib/server/services/admin/images/verify', () => ({
  verifyUploadedImages: vi.fn(async () => ({ ok: true, data: new Map() })),
}))

vi.mock('@/lib/server/storage/image-references', () => ({
  findReferencedImageKeys: vi.fn(async () => new Set<string>()),
}))

vi.mock('@/lib/server/storage/r2-client', () => ({
  r2Client: {
    send: mockR2Send,
  },
}))

vi.mock('@/lib/server/storage/r2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/storage/r2')>()),
  deleteImages: mockDeleteR2Images,
}))

function createFormData(entries: Record<string, string>) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(entries)) {
    formData.set(key, value)
  }
  return formData
}

describe('projects CRUD server actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    mockAuth.mockResolvedValue({
      user: { id: 'lead-user-id' },
      session: { id: 'login-session' },
    })
    mockHandlePermission.mockResolvedValue(true)
    mockGetUserRole.mockResolvedValue('LEAD')

    mockUpdateWhere.mockResolvedValue(undefined)
    mockUpdateSet.mockReturnValue({ where: mockUpdateWhere })
    mockUpdate.mockReturnValue({ set: mockUpdateSet })

    mockDeleteWhere.mockResolvedValue(undefined)
    mockDelete.mockReturnValue({ where: mockDeleteWhere })

    mockSelectLimit.mockResolvedValue([])
    mockSelectWhere.mockReturnValue({
      limit: mockSelectLimit,
    })
    mockSelectFrom.mockReturnValue({ where: mockSelectWhere })
    mockSelect.mockReturnValue({ from: mockSelectFrom })

    mockQuery.projects.findFirst.mockResolvedValue(null)
    mockGetGenerationNameById.mockResolvedValue({ name: 'seed-gen' })
    mockGetProjectCacheContext.mockResolvedValue({
      projectId: 'project-ctx',
      generationName: 'seed-gen',
    })
    mockResolveAdminGenerationScope.mockResolvedValue({
      scope: {
        kind: 'generation',
        generationId: 1,
      },
    })
  })

  it('forbids project creation when the session has no user id', async () => {
    mockAuth.mockResolvedValue({ user: {} })

    const { createProjectAction } =
      await import('@/app/(admin)/admin/projects/create/actions')

    const formData = createFormData({
      name: 'CRUD Project',
      nameKo: 'CRUD 프로젝트',
      description: 'Project Description',
      descriptionKo: '프로젝트 설명',
      content: 'English',
      contentKo: '한국어',
      mainImage: 'https://cdn.example/projects/main.png',
      contentImages: JSON.stringify([
        'https://cdn.example/projects/content-1.png',
      ]),
      participants: JSON.stringify(['user-a']),
      generationId: '1',
    })

    const result = await createProjectAction({ error: '' }, formData)

    expect(result).toBe('FORBIDDEN')
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('returns project validation error when participants are empty', async () => {
    const { createProjectAction } =
      await import('@/app/(admin)/admin/projects/create/actions')

    const formData = createFormData({
      name: 'CRUD Project',
      nameKo: 'CRUD 프로젝트',
      description: 'Project Description',
      descriptionKo: '프로젝트 설명',
      content: 'English',
      contentKo: '한국어',
      mainImage: 'https://cdn.example/projects/main.png',
      contentImages: JSON.stringify([
        'https://cdn.example/projects/content-1.png',
      ]),
      participants: JSON.stringify([]),
      generationId: '1',
    })

    const result = await createProjectAction({ error: '' }, formData)

    expect(result).toEqual({
      error: 'Not saved. Fix the marked fields.',
      fieldErrors: { participants: 'Participants is required' },
    })
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('creates project and invalidates locale-scoped public cache', async () => {
    const projectValues = vi.fn().mockResolvedValue(undefined)
    const participantsValues = vi.fn().mockResolvedValue(undefined)

    mockInsert
      .mockReturnValueOnce({
        values: projectValues,
      })
      .mockReturnValueOnce({
        values: participantsValues,
      })

    const { createProjectAction } =
      await import('@/app/(admin)/admin/projects/create/actions')

    const formData = createFormData({
      name: 'CRUD Project',
      nameKo: 'CRUD 프로젝트',
      description: 'Project Description',
      descriptionKo: '프로젝트 설명',
      content: '<b>English</b>',
      contentKo: '<i>한국어</i>',
      mainImage: 'https://cdn.example/projects/main.png',
      contentImages: JSON.stringify([
        'https://cdn.example/projects/content-1.png',
      ]),
      participants: JSON.stringify(['user-a']),
      generationId: '1',
    })

    await createProjectAction({ error: '' }, formData)

    expect(projectValues).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'CRUD Project',
        nameKo: 'CRUD 프로젝트',
        description: 'Project Description',
        descriptionKo: '프로젝트 설명',
        content: 'bEnglish/b',
        contentKo: 'i한국어/i',
      })
    )
    // ID는 저장하기 전에 정하고, 함께 저장하는 행과 캐시가 같은 ID를 쓴다.
    const { id: projectId } = projectValues.mock.calls[0]![0] as { id: string }
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/)
    expect(participantsValues).toHaveBeenCalledWith([
      {
        projectId,
        userId: 'user-a',
      },
    ])
    expect(mockInvalidateProjectPublicCache).toHaveBeenCalledWith({
      projectId,
      nextGenerationName: 'seed-gen',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/admin/projects')
  })

  it('keeps a saved update when removing old images from R2 fails', async () => {
    const saved = {
      images: [
        'https://cdn.example/projects/keep.png',
        'https://cdn.example/projects/remove.png',
      ],
      mainImage: 'https://cdn.example/projects/main.png',
    }
    mockSelectLimit.mockResolvedValue([saved])
    mockGetGenerationNameById.mockResolvedValue({ name: '3rd' })
    mockQuery.projects.findFirst.mockResolvedValue({
      ...saved,
      generationId: 3,
    })
    mockInsert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) })
    mockR2Send.mockRejectedValue(new Error('R2 down'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { updateProjectAction } =
      await import('@/app/(admin)/admin/projects/[projectId]/edit/actions')

    await updateProjectAction(
      '00000000-0000-4000-8000-000000000222',
      { error: '' },
      createFormData({
        name: 'Updated Project',
        nameKo: '업데이트 프로젝트',
        description: 'Updated Description',
        descriptionKo: '업데이트 설명',
        content: 'Updated',
        contentKo: '업데이트',
        mainImage: 'https://cdn.example/projects/main.png',
        contentImages: JSON.stringify([
          'https://cdn.example/projects/keep.png',
        ]),
        participants: JSON.stringify(['user-a']),
        generationId: '3',
      })
    )

    // DB 커밋 뒤에 R2를 정리하므로, 정리 실패는 저장 결과를 되돌리지 않는다.
    expect(mockUpdateSet).toHaveBeenCalled()
    expect(mockRedirect).toHaveBeenCalledWith(
      '/admin/projects/00000000-0000-4000-8000-000000000222'
    )
    errorSpy.mockRestore()
  })

  it('updates project and deletes removed images from R2', async () => {
    const saved = {
      images: [
        'https://cdn.example/projects/keep.png',
        'https://cdn.example/projects/remove.png',
      ],
      mainImage: 'https://cdn.example/projects/old-main.png',
    }
    mockSelectLimit.mockResolvedValue([saved])
    mockGetGenerationNameById.mockResolvedValue({ name: '3rd' })
    mockQuery.projects.findFirst.mockResolvedValue({
      ...saved,
      generationId: 3,
    })

    const usersToProjectsValues = vi.fn().mockResolvedValue(undefined)
    mockInsert.mockReturnValue({
      values: usersToProjectsValues,
    })

    const { updateProjectAction } =
      await import('@/app/(admin)/admin/projects/[projectId]/edit/actions')

    const formData = createFormData({
      name: 'Updated Project',
      nameKo: '업데이트 프로젝트',
      description: 'Updated Description',
      descriptionKo: '업데이트 설명',
      content: '<p>Updated</p>',
      contentKo: '<p>업데이트</p>',
      mainImage: 'https://cdn.example/projects/new-main.png',
      contentImages: JSON.stringify(['https://cdn.example/projects/keep.png']),
      participants: JSON.stringify(['user-a', 'user-b']),
      generationId: '3',
    })

    await updateProjectAction(
      '00000000-0000-4000-8000-000000000222',
      { error: '' },
      formData
    )

    expect(mockR2Send).toHaveBeenCalledTimes(2)
    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Updated Project',
        nameKo: '업데이트 프로젝트',
        description: 'Updated Description',
        descriptionKo: '업데이트 설명',
        content: 'pUpdated/p',
        contentKo: 'p업데이트/p',
        generationId: 3,
      })
    )
    expect(usersToProjectsValues).toHaveBeenCalledWith([
      {
        projectId: '00000000-0000-4000-8000-000000000222',
        userId: 'user-a',
      },
      {
        projectId: '00000000-0000-4000-8000-000000000222',
        userId: 'user-b',
      },
    ])
    expect(mockInvalidateProjectPublicCache).toHaveBeenCalledWith({
      projectId: '00000000-0000-4000-8000-000000000222',
      previousGenerationName: 'seed-gen',
      nextGenerationName: '3rd',
    })
    expect(mockRedirect).toHaveBeenCalledWith(
      '/admin/projects/00000000-0000-4000-8000-000000000222'
    )
  })

  // 새 이미지는 저장할 때 발급된 적 없는 키로 복사된다. 업로드 URL로는 저장된 이미지를 바꿀 수 없다.
  it('stores the copies of new images and cleans up by the stored values', async () => {
    const copyOf = (name: string) => `https://cdn.example/projects/copy-${name}`
    const { verifyUploadedImages } =
      await import('@/lib/server/services/admin/images/verify')
    vi.mocked(verifyUploadedImages).mockResolvedValueOnce({
      ok: true,
      data: new Map([
        ['https://cdn.example/projects/new-main.png', copyOf('main.png')],
        ['https://cdn.example/projects/new-shot.png', copyOf('shot.png')],
      ]),
    })
    const saved = {
      images: ['https://cdn.example/projects/keep.png'],
      mainImage: 'https://cdn.example/projects/old-main.png',
    }
    mockSelectLimit.mockResolvedValue([saved])
    mockGetGenerationNameById.mockResolvedValue({ name: '3rd' })
    mockQuery.projects.findFirst.mockResolvedValue({
      ...saved,
      generationId: 3,
    })
    mockInsert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) })

    const { updateProjectAction } =
      await import('@/app/(admin)/admin/projects/[projectId]/edit/actions')
    await updateProjectAction(
      '00000000-0000-4000-8000-000000000222',
      { error: '' },
      createFormData({
        name: 'Updated Project',
        nameKo: '업데이트 프로젝트',
        description: 'Updated Description',
        descriptionKo: '업데이트 설명',
        content: 'Updated',
        contentKo: '업데이트',
        mainImage: 'https://cdn.example/projects/new-main.png',
        contentImages: JSON.stringify([
          'https://cdn.example/projects/keep.png',
          'https://cdn.example/projects/new-shot.png',
        ]),
        participants: JSON.stringify(['user-a']),
        generationId: '3',
      })
    )

    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        mainImage: copyOf('main.png'),
        images: ['https://cdn.example/projects/keep.png', copyOf('shot.png')],
      })
    )
    // 교체된 예전 대표 이미지만 지운다. 유지한 이미지와 새 복사본은 지우지 않는다.
    expect(mockR2Send).toHaveBeenCalledTimes(1)
    expect(
      (mockR2Send.mock.calls[0]![0] as { input: { Key: string } }).input.Key
    ).toBe('projects/old-main.png')
  })

  it('deletes project from shared delete action path', async () => {
    mockQuery.projects.findFirst.mockResolvedValue({
      images: ['https://cdn.example/projects/image-1.png'],
      mainImage: 'https://cdn.example/projects/main.png',
    })
    mockDeleteR2Images.mockResolvedValue(true)
    mockGetProjectCacheContext.mockResolvedValue({
      projectId: '00000000-0000-4000-8000-000000000666',
      generationName: 'seed-gen',
    })

    const { deleteResourceAction } =
      await import('@/app/components/admin/data-delete-button/actions')

    const formData = new FormData()
    formData.set('dataType', 'projects')
    formData.set('dataId', '00000000-0000-4000-8000-000000000666')

    await deleteResourceAction({ error: '' }, formData)

    expect(mockDeleteR2Images).toHaveBeenCalledWith([
      'projects/image-1.png',
      'projects/main.png',
    ])
    expect(mockDelete).toHaveBeenCalled()
    expect(mockInvalidateProjectPublicCache).toHaveBeenCalledWith({
      projectId: '00000000-0000-4000-8000-000000000666',
      previousGenerationName: 'seed-gen',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/admin/projects')
  })
  it('cleans up images and succeeds when cache invalidation throws after deletion', async () => {
    mockQuery.projects.findFirst.mockResolvedValue({
      images: ['https://cdn.example/projects/image.png'],
      mainImage: 'https://cdn.example/projects/main.png',
    })
    mockDeleteR2Images.mockResolvedValue(true)
    mockGetProjectCacheContext.mockResolvedValue({ generationName: 'seed-gen' })
    mockInvalidateProjectPublicCache.mockImplementationOnce(() => {
      throw new Error('cache unavailable')
    })
    const { deleteProject } =
      await import('@/lib/server/services/admin/projects')
    const result = await deleteProject(
      { userId: 'lead', role: 'LEAD', via: 'web', scopes: 'session' },
      '00000000-0000-4000-8000-000000000555'
    )
    expect(result).toEqual({
      ok: true,
      data: { id: '00000000-0000-4000-8000-000000000555' },
    })
    expect(mockDeleteR2Images).toHaveBeenCalledWith([
      'projects/image.png',
      'projects/main.png',
    ])
  })
})
