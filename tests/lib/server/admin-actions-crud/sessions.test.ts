import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockHandlePermission = vi.fn()
const mockGetUserRole = vi.fn()
const mockInvalidateSessionPublicCache = vi.fn()
const mockRedirect = vi.fn()
const mockForbidden = vi.fn(() => 'FORBIDDEN')

const mockInsert = vi.fn()
const mockUpdate = vi.fn()
const mockDelete = vi.fn()
const mockSelect = vi.fn()
const mockR2Send = vi.fn()
const mockSendEmails = vi.fn()
const mockDeleteR2Images = vi.fn()

const mockUpdateWhere = vi.fn()
const mockUpdateSet = vi.fn()
const mockDeleteWhere = vi.fn()
const mockSelectLimit = vi.fn()
const mockSelectWhere = vi.fn()
const mockSelectFrom = vi.fn()
const mockResolveAdminGenerationScope = vi.fn()

const mockQuery = {
  generations: {
    findFirst: vi.fn(),
  },
  parts: {
    findFirst: vi.fn(),
  },
  sessions: {
    findFirst: vi.fn(),
  },
}

const mockGetGenerationNameForPartId = vi.fn()
const mockGetSessionCacheContext = vi.fn()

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
  invalidateSessionPublicCache: mockInvalidateSessionPublicCache,
  invalidateGenerationPublicCache: vi.fn(),
  invalidateMemberPublicCache: vi.fn(),
  invalidatePartPublicCache: vi.fn(),
  invalidateProjectPublicCache: vi.fn(),
}))

vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNameForPartId: mockGetGenerationNameForPartId,
  getSessionCacheContext: mockGetSessionCacheContext,
  getProjectCacheContext: vi.fn(),
  getGenerationNameById: vi.fn(),
}))

vi.mock('@/lib/server/admin-generation-scope', () => ({
  resolveAdminGenerationScope: mockResolveAdminGenerationScope,
}))

vi.mock('@/lib/admin-i18n/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-i18n/server')>()),
  getAdminLocale: async () => 'en',
}))

vi.mock('@/lib/server/env', () => ({
  getR2BucketEnv: () => ({ R2_BUCKET_NAME: 'test-bucket' }),
  getSiteEnv: () => ({ NEXT_PUBLIC_SITE_URL: 'https://gdgoc.test' }),
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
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

vi.mock('@/lib/server/email', () => ({ sendEmails: mockSendEmails }))

function createFormData(entries: Record<string, string>) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(entries)) {
    formData.set(key, value)
  }
  return formData
}

describe('sessions CRUD server actions', () => {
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

    mockQuery.parts.findFirst.mockResolvedValue({
      id: 2,
      name: 'seed-part',
      generationsId: 1,
      generation: {
        name: 'seed-gen',
      },
    })

    mockQuery.generations.findFirst.mockResolvedValue({
      id: 1,
      name: 'seed-gen',
      parts: [],
    })
    mockQuery.sessions.findFirst.mockResolvedValue(null)
    mockGetGenerationNameForPartId.mockResolvedValue('seed-gen')
    mockGetSessionCacheContext.mockResolvedValue({
      sessionId: 'session-ctx',
      generationName: 'seed-gen',
    })
    mockResolveAdminGenerationScope.mockResolvedValue({
      scope: {
        kind: 'generation',
        generationId: 1,
      },
    })
  })

  it('returns session validation error when end time is before start time', async () => {
    const { createSessionAction } =
      await import('@/app/(admin)/admin/sessions/create/actions')

    const formData = createFormData({
      name: 'CRUD Session',
      nameKo: 'CRUD 세션',
      description: 'Session Description',
      descriptionKo: '세션 설명',
      mainImage: '',
      contentImages: JSON.stringify([]),
      startAt: '2026-03-20T12:00',
      endAt: '2026-03-20T10:00',
      location: 'Room 201',
      locationKo: '201호',
      maxCapacity: '30',
      internalOpen: 'false',
      publicOpen: 'true',
      partId: '2',
      participantId: JSON.stringify(['user-a']),
      type: 'Part Session',
      category: 'tech_talk',
      displayOnWebsite: 'true',
    })

    const result = await createSessionAction({ error: '' }, formData)

    expect(result).toEqual({
      error: 'Not saved. Fix the marked fields.',
      fieldErrors: { endAt: 'Start time must be before end time' },
    })
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('creates session and invalidates public pages', async () => {
    const sessionValues = vi.fn().mockResolvedValue(undefined)
    const participantValues = vi.fn().mockResolvedValue(undefined)

    mockInsert
      .mockReturnValueOnce({
        values: sessionValues,
      })
      .mockReturnValueOnce({
        values: participantValues,
      })

    const { createSessionAction } =
      await import('@/app/(admin)/admin/sessions/create/actions')

    const formData = createFormData({
      name: 'CRUD Session',
      nameKo: 'CRUD 세션',
      description: '<p>Session Description</p>',
      descriptionKo: '<p>세션 설명</p>',
      mainImage: 'https://cdn.example/sessions/crud-session.webp',
      contentImages: JSON.stringify([]),
      startAt: '2026-03-20T10:00',
      endAt: '2026-03-20T12:00',
      location: 'Room 201',
      locationKo: '201호',
      maxCapacity: '30',
      internalOpen: 'false',
      publicOpen: 'true',
      partId: '2',
      participantId: JSON.stringify(['user-a']),
      type: 'Part Session',
      category: 'tech_talk',
      displayOnWebsite: 'true',
    })

    // 새 이미지는 저장할 때 발급된 적 없는 키로 복사되고, 복사본의 URL이 저장된다.
    const { verifyUploadedImages } =
      await import('@/lib/server/services/admin/images/verify')
    vi.mocked(verifyUploadedImages).mockResolvedValueOnce({
      ok: true,
      data: new Map([
        [
          'https://cdn.example/sessions/crud-session.webp',
          'https://cdn.example/sessions/copy.webp',
        ],
      ]),
    })

    await createSessionAction({ error: '' }, formData)

    expect(sessionValues).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'CRUD Session',
        nameKo: 'CRUD 세션',
        description: 'pSession Description/p',
        descriptionKo: 'p세션 설명/p',
        mainImage: 'https://cdn.example/sessions/copy.webp',
        partId: 2,
        publicOpen: true,
      })
    )
    // ID는 저장하기 전에 정하고, 함께 저장하는 행과 캐시가 같은 ID를 쓴다.
    const { id: sessionId } = sessionValues.mock.calls[0]![0] as { id: string }
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)
    expect(participantValues).toHaveBeenCalledWith([
      {
        userId: 'user-a',
        sessionId,
      },
    ])
    expect(mockInvalidateSessionPublicCache).toHaveBeenCalledWith({
      sessionId,
      nextGenerationName: 'seed-gen',
    })
    expect(mockSendEmails).not.toHaveBeenCalled()
    expect(mockRedirect).toHaveBeenCalledWith('/admin/sessions')
  })

  it('creates a published session without a main image using the column default', async () => {
    const sessionValues = vi.fn().mockResolvedValue(undefined)

    mockInsert
      .mockReturnValueOnce({ values: sessionValues })
      .mockReturnValueOnce({
        values: vi.fn().mockResolvedValue(undefined),
      })

    const { createSessionAction } =
      await import('@/app/(admin)/admin/sessions/create/actions')

    const result = await createSessionAction(
      { error: '' },
      createFormData({
        name: 'Public Session',
        nameKo: '공개 세션',
        description: 'Session Description',
        descriptionKo: '세션 설명',
        mainImage: '',
        contentImages: JSON.stringify([]),
        startAt: '2026-03-20T10:00',
        endAt: '2026-03-20T12:00',
        location: 'Room 201',
        locationKo: '201호',
        maxCapacity: '30',
        internalOpen: 'false',
        publicOpen: 'true',
        partId: '2',
        participantId: JSON.stringify(['user-a']),
        type: 'Part Session',
        category: 'tech_talk',
        displayOnWebsite: 'true',
      })
    )

    expect(result).toBeUndefined()
    expect(sessionValues).toHaveBeenCalledWith(
      expect.objectContaining({ displayOnWebsite: true })
    )
    expect(sessionValues.mock.calls[0]?.[0]).not.toHaveProperty('mainImage')
    expect(mockRedirect).toHaveBeenCalledWith('/admin/sessions')
  })

  it('updates session and refreshes participant mappings', async () => {
    const saved = {
      images: [
        'https://cdn.example/sessions/keep.png',
        'https://cdn.example/sessions/remove.png',
      ],
      mainImage: 'https://cdn.example/sessions/old-main.png',
    }
    mockSelectLimit.mockResolvedValue([saved])

    const participantValues = vi.fn().mockResolvedValue(undefined)
    mockInsert.mockReturnValue({
      values: participantValues,
    })
    mockQuery.sessions.findFirst.mockResolvedValue({
      ...saved,
      id: '00000000-0000-4000-8000-000000000444',
      part: {
        generationsId: 1,
      },
    })

    const { updateSessionAction } =
      await import('@/app/(admin)/admin/sessions/[sessionId]/edit/actions')

    const formData = createFormData({
      name: 'Updated Session',
      nameKo: '업데이트 세션',
      description: '<p>Updated Session Description</p>',
      descriptionKo: '<p>업데이트 세션 설명</p>',
      mainImage: 'https://cdn.example/sessions/new-main.png',
      contentImages: JSON.stringify(['https://cdn.example/sessions/keep.png']),
      generationId: '1',
      startAt: '2026-03-20T10:00',
      endAt: '2026-03-20T12:00',
      internalOpen: 'true',
      publicOpen: 'false',
      location: 'Room 301',
      locationKo: '301호',
      maxCapacity: '40',
      partId: '2',
      participantId: JSON.stringify(['user-a', 'user-b']),
      type: 'General Session',
      category: 'tech_talk',
      displayOnWebsite: 'false',
    })

    await updateSessionAction(
      '00000000-0000-4000-8000-000000000444',
      { error: '' },
      formData
    )

    expect(mockR2Send).toHaveBeenCalledTimes(2)
    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Updated Session',
        nameKo: '업데이트 세션',
        description: 'pUpdated Session Description/p',
        descriptionKo: 'p업데이트 세션 설명/p',
        partId: 2,
        type: 'General Session',
        updatedAt: expect.any(Date),
      })
    )
    expect(participantValues).toHaveBeenCalledWith([
      {
        userId: 'user-a',
        sessionId: '00000000-0000-4000-8000-000000000444',
      },
      {
        userId: 'user-b',
        sessionId: '00000000-0000-4000-8000-000000000444',
      },
    ])
    expect(mockInvalidateSessionPublicCache).toHaveBeenCalledWith({
      sessionId: '00000000-0000-4000-8000-000000000444',
      previousGenerationName: 'seed-gen',
      nextGenerationName: 'seed-gen',
    })
    expect(mockRedirect).toHaveBeenCalledWith(
      '/admin/sessions/00000000-0000-4000-8000-000000000444'
    )
  })

  it('publishes a hidden session that still uses the default main image', async () => {
    const saved = { images: [], mainImage: '/session-default.png' }
    mockSelectLimit.mockResolvedValue([saved])
    mockInsert.mockReturnValue({
      values: vi.fn().mockResolvedValue(undefined),
    })
    mockQuery.sessions.findFirst.mockResolvedValue({
      ...saved,
      id: '00000000-0000-4000-8000-000000000555',
      displayOnWebsite: false,
      part: {
        generationsId: 1,
      },
    })

    const { updateSessionAction } =
      await import('@/app/(admin)/admin/sessions/[sessionId]/edit/actions')

    const result = await updateSessionAction(
      '00000000-0000-4000-8000-000000000555',
      { error: '' },
      createFormData({
        name: 'Hidden Session',
        nameKo: '비공개 세션',
        description: 'Session Description',
        descriptionKo: '세션 설명',
        mainImage: '',
        contentImages: JSON.stringify([]),
        startAt: '2026-03-20T10:00',
        endAt: '2026-03-20T12:00',
        location: 'Room 201',
        locationKo: '201호',
        maxCapacity: '30',
        internalOpen: 'false',
        publicOpen: 'true',
        partId: '2',
        participantId: JSON.stringify(['user-a']),
        type: 'Part Session',
        category: 'tech_talk',
        displayOnWebsite: 'true',
      })
    )

    expect(result).toBeUndefined()
    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({ displayOnWebsite: true })
    )
    expect(mockUpdateSet.mock.calls[0]?.[0]).not.toHaveProperty('mainImage')
  })

  it('deletes session from shared delete action path', async () => {
    mockQuery.sessions.findFirst.mockResolvedValue({
      images: ['https://cdn.example/sessions/image-1.png'],
      mainImage: 'https://cdn.example/sessions/main.png',
    })
    mockDeleteR2Images.mockResolvedValue(true)
    mockGetSessionCacheContext.mockResolvedValue({
      sessionId: '00000000-0000-4000-8000-000000000555',
      generationName: 'seed-gen',
    })

    const { deleteResourceAction } =
      await import('@/app/components/admin/data-delete-button/actions')

    const formData = new FormData()
    formData.set('dataType', 'sessions')
    formData.set('dataId', '00000000-0000-4000-8000-000000000555')

    await deleteResourceAction({ error: '' }, formData)

    expect(mockDeleteR2Images).toHaveBeenCalledWith([
      'sessions/image-1.png',
      'sessions/main.png',
    ])
    expect(mockDelete).toHaveBeenCalled()
    expect(mockInvalidateSessionPublicCache).toHaveBeenCalledWith({
      sessionId: '00000000-0000-4000-8000-000000000555',
      previousGenerationName: 'seed-gen',
    })
    expect(mockRedirect).toHaveBeenCalledWith('/admin/sessions')
  })
  it('cleans up images and succeeds when cache invalidation throws after deletion', async () => {
    mockQuery.sessions.findFirst.mockResolvedValue({
      images: ['https://cdn.example/sessions/image.png'],
      mainImage: 'https://cdn.example/sessions/main.png',
    })
    mockDeleteR2Images.mockResolvedValue(true)
    mockGetSessionCacheContext.mockResolvedValue({ generationName: 'seed-gen' })
    mockInvalidateSessionPublicCache.mockImplementationOnce(() => {
      throw new Error('cache unavailable')
    })
    const { deleteSession } =
      await import('@/lib/server/services/admin/sessions')
    const result = await deleteSession(
      { userId: 'lead', role: 'LEAD', via: 'web', scopes: 'session' },
      '00000000-0000-4000-8000-000000000555'
    )
    expect(result).toEqual({
      ok: true,
      data: { id: '00000000-0000-4000-8000-000000000555' },
    })
    expect(mockDeleteR2Images).toHaveBeenCalledWith([
      'sessions/image.png',
      'sessions/main.png',
    ])
  })
})
