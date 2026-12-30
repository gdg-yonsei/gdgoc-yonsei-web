import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockHandlePermission = vi.fn()
const mockGetUserRole = vi.fn()
const mockInvalidatePartPublicCache = vi.fn()
const mockRedirect = vi.fn()
const mockForbidden = vi.fn(() => 'FORBIDDEN')

const mockInsert = vi.fn()
const mockUpdate = vi.fn()
const mockDelete = vi.fn()
const mockResolveAdminGenerationScope = vi.fn()
const mockQuery = {
  parts: {
    findFirst: vi.fn(),
  },
  users: {
    findMany: vi.fn(),
  },
}

const mockUpdateWhere = vi.fn()
const mockUpdateSet = vi.fn()
const mockDeleteWhere = vi.fn()
const mockGetGenerationNameById = vi.fn()
const mockGetGenerationNameForPartId = vi.fn()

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
  invalidatePartPublicCache: mockInvalidatePartPublicCache,
  invalidateGenerationPublicCache: vi.fn(),
  invalidateProjectPublicCache: vi.fn(),
  invalidateSessionPublicCache: vi.fn(),
}))

vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNameById: mockGetGenerationNameById,
  getGenerationNameForPartId: mockGetGenerationNameForPartId,
  getProjectCacheContext: vi.fn(),
  getSessionCacheContext: vi.fn(),
}))

vi.mock('@/lib/server/admin-generation-scope', () => ({
  resolveAdminGenerationScope: mockResolveAdminGenerationScope,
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
    query: mockQuery,
    // 조건이 깨지면 batch를 되돌리는 문장. 동작은 part-membership.test.ts가 D1로 검증한다.
    select: () => ({ from: () => undefined }),
    batch: async (statements: unknown[]) => Promise.all(statements),
  },
}))

function createFormData(entries: Record<string, string>) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(entries)) {
    formData.set(key, value)
  }
  return formData
}

describe('parts CRUD server actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    mockAuth.mockResolvedValue({
      user: { id: 'lead-user-id' },
      session: { id: 'login-session' },
    })
    mockHandlePermission.mockResolvedValue(true)
    mockGetUserRole.mockResolvedValue('LEAD')
    mockGetGenerationNameById.mockResolvedValue({ name: '1st' })
    mockGetGenerationNameForPartId.mockResolvedValue('1st')
    mockResolveAdminGenerationScope.mockResolvedValue({
      scope: {
        kind: 'generation',
        generationId: 1,
      },
    })
    mockQuery.parts.findFirst.mockResolvedValue({
      generationsId: 2,
    })
    // 파트에 새로 넣는 사람은 승인된 멤버여야 한다.
    mockQuery.users.findMany.mockResolvedValue(
      ['user-a', 'user-b', 'user-c', 'member'].map((id) => ({
        id,
        role: 'MEMBER',
        usersToParts: [],
      }))
    )

    mockUpdateWhere.mockResolvedValue(undefined)
    mockUpdateSet.mockReturnValue({ where: mockUpdateWhere })
    mockUpdate.mockReturnValue({ set: mockUpdateSet })

    mockDeleteWhere.mockResolvedValue(undefined)
    mockDelete.mockReturnValue({ where: mockDeleteWhere })
  })

  it('returns validation error when part members overlap between lists', async () => {
    const { createPartAction } =
      await import('@/app/(admin)/admin/parts/create/actions')

    const formData = createFormData({
      name: 'Cloud',
      description: 'Cloud Part',
      generationId: '1',
      membersList: JSON.stringify(['user-a']),
      doubleBoardMembersList: JSON.stringify(['user-a']),
    })

    const result = await createPartAction({ error: '' }, formData)

    expect(result).toEqual({
      error:
        'There are duplicate members between members and double board members.',
    })
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('creates part and inserts both primary and secondary members', async () => {
    const partReturning = vi.fn().mockResolvedValue([{ id: 7 }])
    const partValues = vi.fn().mockReturnValue({
      returning: partReturning,
    })
    const userToPartValues = vi.fn().mockResolvedValue(undefined)

    mockInsert
      .mockReturnValueOnce({
        values: partValues,
      })
      .mockReturnValueOnce({
        values: userToPartValues,
      })

    const { createPartAction } =
      await import('@/app/(admin)/admin/parts/create/actions')

    const formData = createFormData({
      name: 'Cloud',
      description: 'Cloud Part',
      generationId: '1',
      membersList: JSON.stringify(['user-a']),
      doubleBoardMembersList: JSON.stringify(['user-b']),
    })

    await createPartAction({ error: '' }, formData)

    expect(partValues).toHaveBeenCalledWith({
      name: 'Cloud',
      description: 'Cloud Part',
      generationsId: 1,
      displayOrder: 10,
    })
    expect(userToPartValues).toHaveBeenCalledWith([
      // 새 파트의 ID는 DB 안에서 고른다. 값은 part-membership.test.ts가 D1로 확인한다.
      { userId: 'user-a', partId: expect.anything(), userType: 'Primary' },
      { userId: 'user-b', partId: expect.anything(), userType: 'Secondary' },
    ])
    expect(mockInvalidatePartPublicCache).toHaveBeenCalledWith(['1st'])
    expect(mockRedirect).toHaveBeenCalledWith('/admin/parts')
  })

  it('updates part, resets member mappings, and inserts new mappings', async () => {
    const userToPartValues = vi.fn().mockResolvedValue(undefined)
    mockInsert.mockReturnValue({
      values: userToPartValues,
    })
    mockGetGenerationNameById.mockResolvedValue({ name: '2nd' })

    const { updatePartAction } =
      await import('@/app/(admin)/admin/parts/[partId]/edit/actions')

    mockQuery.parts.findFirst.mockResolvedValue({
      generationsId: 2,
    })

    const formData = createFormData({
      name: 'Cloud Updated',
      description: 'Updated Cloud Part',
      generationId: '2',
      version: 'new',
      membersList: JSON.stringify(['user-a', 'user-b']),
      doubleBoardMembersList: JSON.stringify(['user-c']),
    })

    await updatePartAction('9', { error: '' }, formData)

    expect(mockUpdateSet).toHaveBeenCalledWith({
      name: 'Cloud Updated',
      description: 'Updated Cloud Part',
      generationsId: 2,
      updatedAt: expect.any(Date),
    })
    expect(mockDelete).toHaveBeenCalled()
    expect(userToPartValues).toHaveBeenCalledWith([
      {
        userId: 'user-a',
        partId: 9,
        userType: 'Primary',
      },
      {
        userId: 'user-b',
        partId: 9,
        userType: 'Primary',
      },
      {
        userId: 'user-c',
        partId: 9,
        userType: 'Secondary',
      },
    ])
    expect(mockInvalidatePartPublicCache).toHaveBeenCalledWith(['1st', '2nd'])
    expect(mockRedirect).toHaveBeenCalledWith('/admin/parts/9')
  })

  it('saves display order without replacing Core membership', async () => {
    const values = vi.fn().mockResolvedValue(undefined)
    mockInsert.mockReturnValue({ values })
    mockQuery.parts.findFirst.mockResolvedValue({
      generationsId: 2,
      usersToParts: [{ userId: 'core', userType: 'Core' }],
    })
    const { updatePartAction } =
      await import('@/app/(admin)/admin/parts/[partId]/edit/actions')
    await updatePartAction(
      '9',
      { error: '' },
      createFormData({
        name: 'Cloud',
        description: '',
        generationId: '2',
        displayOrder: '0',
        version: 'new',
        membersList: JSON.stringify(['core', 'member']),
        doubleBoardMembersList: '[]',
      })
    )
    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({ displayOrder: 0 })
    )
    expect(values).toHaveBeenCalledWith([
      { userId: 'member', partId: 9, userType: 'Primary' },
    ])
    const { SQLiteSyncDialect } = await import('drizzle-orm/sqlite-core')
    const deletion = new SQLiteSyncDialect().sqlToQuery(
      mockDeleteWhere.mock.calls[0]![0]
    )
    expect(deletion.sql).toContain('"users_to_parts"."userType" in')
    expect(deletion.params).toEqual([9, 'Primary', 'Secondary'])
    expect(mockInvalidatePartPublicCache).toHaveBeenCalled()
  })

  it.each(['', '1.5', 'abc', '2147483648'])(
    'rejects invalid display order %j before writes',
    async (displayOrder) => {
      const { updatePartAction } =
        await import('@/app/(admin)/admin/parts/[partId]/edit/actions')
      const result = await updatePartAction(
        '9',
        { error: '' },
        createFormData({
          name: 'Cloud',
          description: '',
          generationId: '2',
          displayOrder,
          membersList: '[]',
          doubleBoardMembersList: '[]',
        })
      )
      expect(result?.error).toBeTruthy()
      expect(mockUpdate).not.toHaveBeenCalled()
      expect(mockDelete).not.toHaveBeenCalled()
    }
  )

  it('deletes part from shared delete action path', async () => {
    const { deleteResourceAction } =
      await import('@/app/components/admin/data-delete-button/actions')

    const formData = new FormData()
    formData.set('dataType', 'parts')
    formData.set('dataId', '9')

    await deleteResourceAction({ error: '' }, formData)

    expect(mockDelete).toHaveBeenCalled()
    expect(mockInvalidatePartPublicCache).toHaveBeenCalledWith(['1st'])
    expect(mockRedirect).toHaveBeenCalledWith('/admin/parts')
  })
})
