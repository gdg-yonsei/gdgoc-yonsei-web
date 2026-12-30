import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuth = vi.fn()
const mockHandlePermission = vi.fn()
const mockGetUserRole = vi.fn()
const mockUserFindFirst = vi.fn()
const mockInvalidateMemberPublicCache = vi.fn()
const mockRedirect = vi.fn()
// forbidden 대역도 throw해야 가드 뒤 코드가 실행되지 않고 실제 동작과 같아진다.
const mockForbidden = vi.fn(() => {
  throw new Error('FORBIDDEN')
})

const mockUpdate = vi.fn()
const mockDelete = vi.fn()

const mockUpdateWhere = vi.fn()
const mockUpdateSet = vi.fn()
const mockDeleteWhere = vi.fn()
const mockGetGenerationNamesForUserId = vi.fn()

vi.mock('@/auth', () => ({
  getAuthSession: mockAuth,
}))

vi.mock('@/lib/server/fetcher/admin/get-user-role', () => ({
  getUserRole: mockGetUserRole,
}))

vi.mock('@/lib/server/services/admin/authorize', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/services/admin/authorize')
  >()),
  // 이 파일의 CORE 사례는 같은 기수의 멤버를 고친다.
  sharesGenerationWith: vi.fn(async () => true),
}))

vi.mock('@/lib/server/permission/has-permission', () => ({
  hasPermission: mockHandlePermission,
}))

vi.mock('@/lib/server/cache', () => ({
  invalidateMemberPublicCache: mockInvalidateMemberPublicCache,
}))

// 새 이미지의 R2 객체 확인은 services/image-verify.test.ts가 검증한다. 여기서는 통과시킨다.
vi.mock('@/lib/server/services/admin/images/verify', () => ({
  verifyUploadedImages: vi.fn(async () => ({ ok: true, data: new Map() })),
}))

vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNamesForUserId: mockGetGenerationNamesForUserId,
}))

vi.mock('next/navigation', () => ({
  redirect: mockRedirect,
  forbidden: mockForbidden,
}))

vi.mock('@/db', () => ({
  db: {
    update: mockUpdate,
    delete: mockDelete,
    query: { users: { findFirst: mockUserFindFirst } },
  },
}))

// 역할 조건을 batch 안에서 다시 확인하는 것은 services/member-rules.test.ts가 실제 DB로 확인한다.
vi.mock('@/db/batch', () => ({
  runBatch: (statements: unknown[]) => Promise.all(statements),
  guard: () => undefined,
  isGuardFailure: () => false,
}))

function createFormData(entries: Record<string, string>) {
  const formData = new FormData()
  for (const [key, value] of Object.entries(entries)) {
    formData.set(key, value)
  }
  return formData
}

describe('members CRUD server actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    mockAuth.mockResolvedValue({
      user: { id: 'lead-user-id' },
      session: { id: 'login-session' },
    })
    mockHandlePermission.mockResolvedValue(true)
    mockGetGenerationNamesForUserId.mockResolvedValue(['5th'])

    mockUpdateWhere.mockResolvedValue(undefined)
    mockUpdateSet.mockReturnValue({ where: mockUpdateWhere })
    mockUpdate.mockReturnValue({ set: mockUpdateSet })

    mockDeleteWhere.mockResolvedValue(undefined)
    mockDelete.mockReturnValue({ where: mockDeleteWhere })
    mockGetUserRole.mockResolvedValue('LEAD')
    mockUserFindFirst.mockResolvedValue({
      id: 'pending-1',
      role: 'UNVERIFIED',
      email: 'pending-1@example.com',
      image: null,
    })
  })

  it('returns forbidden when member edit permission is denied', async () => {
    mockGetUserRole.mockResolvedValue('MEMBER')

    const { updateMemberAction } =
      await import('@/app/(admin)/admin/members/[memberId]/edit/actions')

    const formData = createFormData({
      name: 'updated-member',
      firstName: 'Updated',
      firstNameKo: '업데이트',
      lastName: 'Member',
      lastNameKo: '멤버',
      email: 'updated-member@example.com',
      githubId: 'updated-gh',
      instagramId: 'updated-ig',
      linkedInId: 'https://linkedin.com/in/updated',
      major: 'Computer Science',
      studentId: '20260001',
      telephone: '010-1234 5678',
      role: 'CORE',
      isForeigner: 'false',
      profileImage: 'https://cdn.example/users/u1.png',
    })

    await expect(
      updateMemberAction('member-1', { error: '' }, formData)
    ).rejects.toThrow('FORBIDDEN')

    expect(mockForbidden).toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('updates member profile and applies role when allowed', async () => {
    mockGetUserRole.mockResolvedValue('LEAD')

    const { updateMemberAction } =
      await import('@/app/(admin)/admin/members/[memberId]/edit/actions')

    const formData = createFormData({
      name: 'updated-member',
      firstName: 'Updated',
      firstNameKo: '업데이트',
      lastName: 'Member',
      lastNameKo: '멤버',
      email: 'updated-member@example.com',
      // 폼이 그려질 때의 주소. 저장된 주소와 같아야 이메일을 바꿀 수 있다.
      renderedEmail: 'pending-1@example.com',
      githubId: 'updated-gh',
      instagramId: 'updated-ig',
      linkedInId: 'https://linkedin.com/in/updated',
      major: 'Computer Science',
      studentId: '20260001',
      telephone: '010-1234 5678',
      role: 'CORE',
      isForeigner: 'false',
      profileImage: 'https://cdn.example/users/u1.png',
    })

    await updateMemberAction('member-1', { error: '' }, formData)

    expect(mockUpdateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'updated-member@example.com',
        emailVerified: true,
        telephone: '01012345678',
        role: 'CORE',
      })
    )
    expect(mockInvalidateMemberPublicCache).toHaveBeenCalledWith({
      memberId: 'member-1',
      generationNames: ['5th'],
    })
    expect(mockRedirect).toHaveBeenCalledWith('/admin/members/member-1')
  })

  it('shows a conflict instead of saving when the email changed after the form was rendered', async () => {
    mockGetUserRole.mockResolvedValue('LEAD')
    mockUserFindFirst.mockResolvedValue({
      id: 'member-1',
      role: 'MEMBER',
      email: 'changed-by-member@example.com',
      image: null,
    })

    const { updateMemberAction } =
      await import('@/app/(admin)/admin/members/[memberId]/edit/actions')

    const formData = createFormData({
      name: 'member',
      firstName: 'Mem',
      firstNameKo: '멤',
      lastName: 'Ber',
      lastNameKo: '버',
      email: 'victim@example.com',
      renderedEmail: 'victim@example.com',
      isForeigner: 'false',
    })

    await expect(
      updateMemberAction('member-1', { error: '' }, formData)
    ).resolves.toEqual({ error: expect.stringContaining('Reload') })
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it('updates member profile without role field when role permission is denied', async () => {
    // CORE 는 낮은 역할 멤버의 정보를 고칠 수 있지만 역할·이메일은 바꿀 수 없다.
    mockGetUserRole.mockResolvedValue('CORE')
    mockUserFindFirst.mockResolvedValue({
      id: 'member-2',
      role: 'MEMBER',
      email: 'updated-member@example.com',
    })

    const { updateMemberAction } =
      await import('@/app/(admin)/admin/members/[memberId]/edit/actions')

    const formData = createFormData({
      name: 'updated-member',
      firstName: 'Updated',
      firstNameKo: '업데이트',
      lastName: 'Member',
      lastNameKo: '멤버',
      email: 'updated-member@example.com',
      githubId: 'updated-gh',
      instagramId: 'updated-ig',
      linkedInId: 'https://linkedin.com/in/updated',
      major: 'Computer Science',
      studentId: '20260001',
      telephone: '010-1234-5678',
      role: 'CORE',
      isForeigner: 'false',
      profileImage: 'https://cdn.example/users/u1.png',
    })

    await updateMemberAction('member-2', { error: '' }, formData)

    const setArg = mockUpdateSet.mock.calls[0]![0]
    expect(setArg).not.toHaveProperty('role')
  })

  it('forbids a CORE from editing a LEAD from the web form', async () => {
    mockGetUserRole.mockResolvedValue('CORE')
    mockUserFindFirst.mockResolvedValue({
      id: 'lead-1',
      role: 'LEAD',
      email: 'lead@example.com',
    })

    const { updateMemberAction } =
      await import('@/app/(admin)/admin/members/[memberId]/edit/actions')

    const formData = createFormData({
      name: 'lead',
      firstName: 'Lead',
      firstNameKo: '리드',
      lastName: 'User',
      lastNameKo: '유저',
      email: 'attacker@example.com',
      isForeigner: 'false',
    })

    await expect(
      updateMemberAction('lead-1', { error: '' }, formData)
    ).rejects.toThrow('FORBIDDEN')
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('approves pending member and maps role value', async () => {
    const { acceptMemberAction } =
      await import('@/app/(admin)/admin/members/accept/actions')

    const formData = createFormData({
      userId: 'pending-1',
      role: 'core',
    })

    await acceptMemberAction({ error: '' }, formData)

    expect(mockUpdateSet).toHaveBeenCalledWith({
      role: 'CORE',
      isSuperAdmin: false,
    })
    expect(mockInvalidateMemberPublicCache).toHaveBeenCalledWith({
      memberId: 'pending-1',
      generationNames: ['5th'],
    })
    expect(mockRedirect).toHaveBeenCalledWith('/admin/members/accept')
  })

  it('deletes pending user from accept page', async () => {
    const { deleteMemberAction } =
      await import('@/app/(admin)/admin/members/accept/actions')

    const formData = createFormData({
      userId: 'pending-1',
    })

    await deleteMemberAction({ error: '' }, formData)

    expect(mockDelete).toHaveBeenCalled()
    expect(mockInvalidateMemberPublicCache).toHaveBeenCalledWith({
      memberId: 'pending-1',
      generationNames: ['5th'],
    })
    expect(mockRedirect).toHaveBeenCalledWith('/admin/members/accept')
  })
})
