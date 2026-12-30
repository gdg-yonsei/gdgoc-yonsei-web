import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  sharesGenerationWith,
  getMember,
  findUser,
  findUsers,
  dbUpdate,
  dbDelete,
  getMembers,
  loadAccessibleGenerations,
  cleanupDeletedResource,
  verifyUploadedImages,
  startEmailChange,
} = vi.hoisted(() => ({
  startEmailChange: vi.fn(async () => undefined),
  verifyUploadedImages: vi.fn(),
  cleanupDeletedResource: vi.fn(async () => undefined),
  sharesGenerationWith: vi.fn(),
  getMember: vi.fn(),
  findUser: vi.fn(),
  findUsers: vi.fn(),
  dbUpdate: vi.fn(),
  dbDelete: vi.fn(),
  getMembers: vi.fn(),
  loadAccessibleGenerations: vi.fn(),
}))

vi.mock('@/db', () => ({
  db: {
    query: { users: { findFirst: findUser, findMany: findUsers } },
    update: dbUpdate,
    delete: dbDelete,
  },
}))
// 역할 조건을 batch 안에서 다시 확인하는 것은 services/member-rules.test.ts가 실제 DB로 확인한다.
vi.mock('@/db/batch', () => ({
  runBatch: (statements: unknown[]) => Promise.all(statements),
  guard: () => undefined,
  isGuardFailure: () => false,
}))
vi.mock('@/lib/server/fetcher/admin/get-members', () => ({ getMembers }))
vi.mock('@/lib/server/services/admin/authorize', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/services/admin/authorize')
  >()),
  loadAccessibleGenerations,
  sharesGenerationWith,
}))
vi.mock('@/lib/server/fetcher/admin/get-member', () => ({ getMember }))
vi.mock('@/lib/server/services/admin/deleted-resource-cleanup', () => ({
  cleanupDeletedResource,
}))
vi.mock('@/lib/server/cache', () => ({
  invalidateMemberPublicCache: vi.fn(),
}))
vi.mock('@/lib/server/services/admin/images/verify', () => ({
  verifyUploadedImages,
}))
// 확인 흐름 자체는 email-change.test.ts가 실제 DB로 확인한다.
vi.mock('@/lib/server/services/admin/email-change', () => ({
  dropPendingEmailChange: vi.fn(async () => undefined),
  reserveEmailChangeRequest: () => ({ ok: true, data: null }),
  startEmailChange,
}))
vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNamesForUserId: vi.fn(async () => []),
}))

import {
  approveMember,
  deleteMember,
  getMemberDetail,
  getMemberForEdit,
  listMembers,
  listPendingMembers,
  memberToInput,
  updateMember,
  updateMemberProfileImage,
  updateMemberRole,
} from '@/lib/server/services/admin/members'
import type { Actor, Role } from '@/lib/server/services/admin/types'

const actor = (role: Role, userId = 'me'): Actor => ({
  userId,
  role,
  scopes: ['gyms:read', 'gyms:write', 'gyms:admin'],
  via: 'mcp',
})

const webActor = (role: Role, userId = 'me'): Actor => ({
  userId,
  role,
  scopes: 'session',
  via: 'web',
})

const validMember = {
  name: 'Member',
  firstName: 'Mem',
  firstNameKo: '멤',
  lastName: 'Ber',
  lastNameKo: '버',
  email: 'm@example.com',
  githubId: null,
  instagramId: null,
  linkedInId: null,
  major: null,
  studentId: null,
  telephone: null,
  role: null,
  isForeigner: false,
  profileImage: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  loadAccessibleGenerations.mockResolvedValue([{ id: 1, name: '1st' }])
  sharesGenerationWith.mockResolvedValue(true)
  verifyUploadedImages.mockResolvedValue({ ok: true, data: new Map() })
})

describe('members service', () => {
  it('forbids CORE from changing roles', async () => {
    await expect(
      updateMemberRole(actor('CORE'), { userId: 'x', role: 'LEAD' })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('refuses a LEAD deleting their own account through admin tools', async () => {
    findUser.mockResolvedValue({ id: 'me', role: 'LEAD' })
    await expect(deleteMember(actor('LEAD'), 'me')).resolves.toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
    expect(dbDelete).not.toHaveBeenCalled()
  })

  it('only approves UNVERIFIED users', async () => {
    findUser.mockResolvedValue({ id: 'x', role: 'MEMBER' })
    await expect(
      approveMember(actor('LEAD'), { userId: 'x', role: 'member' })
    ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('forbids MEMBER from updating another member', async () => {
    await expect(
      updateMember(actor('MEMBER'), 'someone-else', validMember)
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('filters the member list by role and name query', async () => {
    getMembers.mockResolvedValue([
      {
        id: 'a',
        name: 'Alice',
        firstName: 'Alice',
        lastName: 'Kim',
        firstNameKo: '앨리스',
        lastNameKo: '김',
        role: 'CORE',
      },
      {
        id: 'b',
        name: 'Bob',
        firstName: 'Bob',
        lastName: 'Lee',
        firstNameKo: '밥',
        lastNameKo: '이',
        role: 'MEMBER',
      },
    ])
    const result = await listMembers(actor('CORE'), { role: 'MEMBER' })
    expect(result.ok && result.data.map((m) => m.id)).toEqual(['b'])
    const byName = await listMembers(actor('CORE'), { query: '앨리' })
    expect(byName.ok && byName.data.map((m) => m.id)).toEqual(['a'])
  })

  it('lists pending sign-ups only for users who can approve them', async () => {
    findUsers.mockResolvedValue([
      { id: 'p1', name: 'Pending', email: 'p@x.com' },
    ])
    await expect(listPendingMembers(actor('CORE'))).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    await expect(listPendingMembers(actor('LEAD'))).resolves.toEqual({
      ok: true,
      data: [{ id: 'p1', name: 'Pending', email: 'p@x.com' }],
    })
  })

  it('forbids CORE from editing a LEAD profile', async () => {
    findUser.mockResolvedValue({
      id: 'lead',
      role: 'LEAD',
      email: 'lead@x.com',
    })
    await expect(
      updateMember(actor('CORE'), 'lead', {
        ...validMember,
        email: 'lead@x.com',
      })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it("forbids CORE from changing a member's email", async () => {
    findUser.mockResolvedValue({ id: 'm1', role: 'MEMBER', email: 'old@x.com' })
    await expect(
      updateMember(actor('CORE'), 'm1', {
        ...validMember,
        email: 'attacker@x.com',
      })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('lets CORE edit a member profile when the email is unchanged', async () => {
    findUser.mockResolvedValue({
      id: 'm1',
      role: 'MEMBER',
      email: 'm@example.com',
    })
    const where = vi.fn(async () => undefined)
    const set = vi.fn(() => ({ where }))
    dbUpdate.mockReturnValue({ set })
    await expect(
      updateMember(actor('CORE'), 'm1', validMember)
    ).resolves.toEqual({
      ok: true,
      data: { id: 'm1' },
    })
  })

  // undefined는 Drizzle이 UPDATE에서 빼므로, 번호를 지워도 예전 번호가 남는다.
  it('clears the phone number when it is removed', async () => {
    findUser.mockResolvedValue({
      id: 'm1',
      role: 'MEMBER',
      email: 'm@example.com',
    })
    const set = vi.fn((values: Record<string, unknown>) => {
      void values
      return { where: vi.fn(async () => undefined) }
    })
    dbUpdate.mockReturnValue({ set })

    const result = await updateMember(actor('LEAD'), 'm1', {
      ...validMember,
      telephone: null,
    })

    expect(result.ok).toBe(true)
    expect(set.mock.calls[0]![0]).toHaveProperty('telephone', null)
  })

  it('returns NOT_FOUND for an unknown member', async () => {
    findUser.mockResolvedValue(undefined)
    await expect(
      updateMember(actor('LEAD'), 'ghost', validMember)
    ).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('hides contact details of members outside your generations', async () => {
    getMember.mockResolvedValue({
      id: 'x',
      name: 'X',
      email: 'x@x.com',
      telephone: '010',
      studentId: 1,
    })
    sharesGenerationWith.mockResolvedValue(false)
    await expect(getMemberDetail(actor('CORE'), 'x')).resolves.toMatchObject({
      ok: true,
      data: {
        id: 'x',
        name: 'X',
        email: null,
        telephone: null,
        studentId: null,
      },
    })
  })

  it('shows contact details to members of the same generation', async () => {
    getMember.mockResolvedValue({
      id: 'x',
      name: 'X',
      email: 'x@x.com',
      telephone: '010',
      studentId: 1,
    })
    await expect(getMemberDetail(actor('CORE'), 'x')).resolves.toMatchObject({
      data: { email: 'x@x.com', telephone: '010', studentId: 1 },
    })
  })

  it('forbids CORE from editing a member outside their generations', async () => {
    findUser.mockResolvedValue({
      id: 'm1',
      role: 'MEMBER',
      email: 'm@example.com',
    })
    sharesGenerationWith.mockResolvedValue(false)
    await expect(
      updateMember(actor('CORE'), 'm1', validMember)
    ).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('getMemberForEdit returns the full record to someone who may edit it', async () => {
    findUser.mockResolvedValue({
      id: 'm1',
      role: 'MEMBER',
      email: 'm@example.com',
    })
    getMember.mockResolvedValue({
      id: 'm1',
      email: 'm@example.com',
      telephone: '010',
    })
    await expect(getMemberForEdit(actor('CORE'), 'm1')).resolves.toMatchObject({
      ok: true,
      data: { telephone: '010' },
    })
  })

  describe('email changes and account linking', () => {
    const setValues = () => {
      const set = vi.fn((values: Record<string, unknown>) => {
        void values
        return { where: vi.fn(async () => undefined) }
      })
      dbUpdate.mockReturnValue({ set })
      return set
    }

    beforeEach(() => {
      sharesGenerationWith.mockResolvedValue(true)
    })

    // 바로 쓰면 유일 제약 실패 여부로 그 주소가 가입돼 있는지 드러난다(F52).
    it('does not write an email a member typed in for themselves before it is confirmed', async () => {
      findUser.mockResolvedValue({
        id: 'me',
        role: 'MEMBER',
        email: 'me@example.com',
        image: null,
      })
      const set = setValues()

      const result = await updateMember(
        webActor('MEMBER'),
        'me',
        { ...validMember, email: 'Future.Lead@Example.com' },
        { renderedEmail: 'me@example.com' }
      )

      expect(result).toEqual({
        ok: true,
        data: { id: 'me', emailChangePending: true },
      })
      expect(set.mock.calls[0]![0]).not.toHaveProperty('email')
      expect(set.mock.calls[0]![0]).not.toHaveProperty('emailVerified')
      expect(startEmailChange).toHaveBeenCalledWith(
        'me',
        'future.lead@example.com'
      )
    })

    it('keeps an address a LEAD set for another member on the web verified', async () => {
      findUser.mockResolvedValue({
        id: 'm1',
        role: 'MEMBER',
        email: 'old@example.com',
        image: null,
      })
      const set = setValues()

      const result = await updateMember(
        webActor('LEAD'),
        'm1',
        { ...validMember, email: 'new@example.com' },
        { renderedEmail: 'old@example.com' }
      )

      expect(result.ok).toBe(true)
      expect(set.mock.calls[0]![0]).toMatchObject({
        email: 'new@example.com',
        emailVerified: true,
      })
    })

    // gyms:write 토큰이 이메일을 바꾸면 그 주소로 소셜 로그인해 계정을 넘겨받을 수 있다.
    it.each(['LEAD', 'CORE', 'MEMBER'] as const)(
      'refuses any email change through MCP, even by a %s with every scope',
      async (role) => {
        findUser.mockResolvedValue({
          id: 'm1',
          role: 'MEMBER',
          email: 'old@example.com',
          image: null,
        })
        setValues()

        await expect(
          updateMember(
            actor(role),
            'm1',
            { ...validMember, email: 'attacker@example.com' },
            { renderedEmail: 'old@example.com' }
          )
        ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
        expect(dbUpdate).not.toHaveBeenCalled()
      }
    )

    it('refuses an MCP client changing its own email', async () => {
      findUser.mockResolvedValue({
        id: 'me',
        role: 'LEAD',
        email: 'me@example.com',
        image: null,
      })
      setValues()

      await expect(
        updateMember(actor('LEAD'), 'me', {
          ...validMember,
          email: 'attacker@example.com',
        })
      ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(dbUpdate).not.toHaveBeenCalled()
    })

    it('never writes the email or its verified flag when the patch has no email', async () => {
      findUser.mockResolvedValue({
        id: 'm1',
        role: 'MEMBER',
        email: 'changed-meanwhile@example.com',
        image: null,
      })
      const set = setValues()
      const { email: _email, ...withoutEmail } = validMember
      void _email

      const result = await updateMember(actor('LEAD'), 'm1', withoutEmail)

      expect(result.ok).toBe(true)
      expect(set.mock.calls[0]![0]).not.toHaveProperty('email')
      expect(set.mock.calls[0]![0]).not.toHaveProperty('emailVerified')
    })

    it('memberToInput leaves the email out so an MCP merge cannot write it back', () => {
      expect(
        memberToInput({
          name: 'M',
          email: 'm@example.com',
          studentId: null,
        } as Parameters<typeof memberToInput>[0])
      ).not.toHaveProperty('email')
    })

    // 멤버가 폼이 열린 뒤 자기 주소를 바꾸면, LEAD가 손대지 않은 옛 주소가 "LEAD가 바꾼 주소"로
    // 확인 처리되어 저장된다.
    it('rejects a stale form whose email the LEAD never edited', async () => {
      findUser.mockResolvedValue({
        id: 'm1',
        role: 'MEMBER',
        email: 'now@example.com',
        image: null,
      })
      setValues()

      await expect(
        updateMember(
          webActor('LEAD'),
          'm1',
          { ...validMember, email: 'victim@example.com' },
          { renderedEmail: 'victim@example.com' }
        )
      ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })
      expect(dbUpdate).not.toHaveBeenCalled()
    })

    it('rejects an email change that does not say which address the form showed', async () => {
      findUser.mockResolvedValue({
        id: 'm1',
        role: 'MEMBER',
        email: 'old@example.com',
        image: null,
      })
      setValues()

      await expect(
        updateMember(webActor('LEAD'), 'm1', {
          ...validMember,
          email: 'new@example.com',
        })
      ).resolves.toMatchObject({ ok: false, code: 'CONFLICT' })
      expect(dbUpdate).not.toHaveBeenCalled()
    })

    it('does not touch the email or its verified flag when only the case differs', async () => {
      findUser.mockResolvedValue({
        id: 'm1',
        role: 'MEMBER',
        email: 'M@Example.com',
        image: null,
      })
      const set = setValues()

      const result = await updateMember(actor('CORE'), 'm1', validMember)

      expect(result.ok).toBe(true)
      expect(set.mock.calls[0]![0]).not.toHaveProperty('email')
      expect(set.mock.calls[0]![0]).not.toHaveProperty('emailVerified')
    })

    it('rejects a profile image outside our storage but keeps the existing one', async () => {
      const avatar = 'https://avatars.githubusercontent.com/u/1'
      findUser.mockResolvedValue({
        id: 'm1',
        role: 'MEMBER',
        email: 'm@example.com',
        image: avatar,
      })
      setValues()

      expect(
        await updateMember(actor('LEAD'), 'm1', {
          ...validMember,
          profileImage: 'https://tracker.example/pixel.png',
        })
      ).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(
        (
          await updateMember(actor('LEAD'), 'm1', {
            ...validMember,
            profileImage: avatar,
          })
        ).ok
      ).toBe(true)
    })
  })

  // 예전 사진은 공개 버킷에 있어 주소를 아는 사람은 계속 내려받을 수 있다.
  describe('profile photo cleanup', () => {
    const oldPhoto = 'https://cdn.example/users/old.png'
    const newPhoto = 'https://cdn.example/users/new.png'
    const stored = (image: string | null) => ({
      id: 'm1',
      role: 'MEMBER',
      email: 'm@example.com',
      image,
    })

    beforeEach(() => {
      dbUpdate.mockReturnValue({
        set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
      })
      dbDelete.mockReturnValue({ where: vi.fn(async () => undefined) })
    })

    it.each([
      ['replaced', newPhoto],
      ['removed', null],
    ])('deletes the old photo when it is %s', async (_label, next) => {
      findUser.mockResolvedValue(stored(oldPhoto))

      const result = await updateMember(actor('LEAD'), 'm1', {
        ...validMember,
        profileImage: next,
      })

      expect(result.ok).toBe(true)
      expect(cleanupDeletedResource).toHaveBeenCalledWith(
        expect.objectContaining({
          dataType: 'users',
          dataId: 'm1',
          mainImage: oldPhoto,
        })
      )
    })

    it('leaves the photo alone when it did not change', async () => {
      findUser.mockResolvedValue(stored(oldPhoto))

      await updateMember(actor('LEAD'), 'm1', {
        ...validMember,
        profileImage: oldPhoto,
      })

      expect(cleanupDeletedResource).not.toHaveBeenCalled()
    })

    // 새 사진은 저장할 때 발급된 적 없는 키로 복사된다. 저장하는 값과 정리의 비교 기준은 복사본이다.
    it.each([
      [
        'the member form',
        () =>
          updateMember(actor('LEAD'), 'm1', {
            ...validMember,
            profileImage: newPhoto,
          }),
      ],
      [
        'the upload route',
        () =>
          updateMemberProfileImage(actor('LEAD'), 'm1', {
            profileImage: newPhoto,
          }),
      ],
    ])('stores the copy of a new photo from %s', async (_label, save) => {
      const copy = 'https://cdn.example/users/copy.png'
      findUser.mockResolvedValue(stored(oldPhoto))
      verifyUploadedImages.mockResolvedValue({
        ok: true,
        data: new Map([[newPhoto, copy]]),
      })
      const set = vi.fn(() => ({ where: vi.fn(async () => undefined) }))
      dbUpdate.mockReturnValue({ set })

      await expect(save()).resolves.toMatchObject({ ok: true })

      expect(set).toHaveBeenCalledWith(expect.objectContaining({ image: copy }))
      expect(cleanupDeletedResource).toHaveBeenCalledWith(
        expect.objectContaining({ mainImage: oldPhoto })
      )
    })

    it('deletes the old photo when the upload route swaps the image', async () => {
      findUser.mockResolvedValue(stored(oldPhoto))

      const result = await updateMemberProfileImage(actor('LEAD'), 'm1', {
        profileImage: newPhoto,
      })

      expect(result.ok).toBe(true)
      expect(cleanupDeletedResource).toHaveBeenCalledWith(
        expect.objectContaining({ dataType: 'users', mainImage: oldPhoto })
      )
    })

    it.each([
      [
        'the member form',
        () =>
          updateMember(actor('LEAD'), 'm1', {
            ...validMember,
            profileImage: newPhoto,
          }),
      ],
      [
        'the upload route',
        () =>
          updateMemberProfileImage(actor('LEAD'), 'm1', {
            profileImage: newPhoto,
          }),
      ],
    ])(
      'refuses a new photo whose stored object is not an image from %s',
      async (_label, save) => {
        findUser.mockResolvedValue(stored(oldPhoto))
        verifyUploadedImages.mockResolvedValue({
          ok: false,
          code: 'VALIDATION',
          message: 'not an image',
        })

        await expect(save()).resolves.toMatchObject({
          ok: false,
          code: 'VALIDATION',
        })
        expect(verifyUploadedImages).toHaveBeenCalledWith(
          [newPhoto],
          [oldPhoto],
          'users'
        )
        expect(dbUpdate).not.toHaveBeenCalled()
        expect(cleanupDeletedResource).not.toHaveBeenCalled()
      }
    )

    it('deletes the photo of a deleted account', async () => {
      findUser.mockResolvedValue(stored(oldPhoto))
      dbUpdate.mockReturnValue({
        set: () => ({ where: vi.fn(async () => undefined) }),
      })

      const result = await deleteMember(actor('LEAD'), 'm1')

      expect(result.ok).toBe(true)
      expect(cleanupDeletedResource).toHaveBeenCalledWith(
        expect.objectContaining({
          dataType: 'users',
          dataId: 'm1',
          mainImage: oldPhoto,
        })
      )
    })

    it('still reports success when the cleanup fails after the save', async () => {
      findUser.mockResolvedValue(stored(oldPhoto))
      cleanupDeletedResource.mockRejectedValueOnce(new Error('R2 down'))

      await expect(
        updateMember(actor('LEAD'), 'm1', {
          ...validMember,
          profileImage: null,
        })
      ).resolves.toEqual({ ok: true, data: { id: 'm1' } })
    })
  })
})
