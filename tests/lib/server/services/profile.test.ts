import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  dbUpdate,
  updateSet,
  findUser,
  cleanupDeletedResource,
  verifyUploadedImages,
  startEmailChange,
} = vi.hoisted(() => {
  const updateWhere = vi.fn(async () => undefined)
  const updateSet = vi.fn((values: Record<string, unknown>) => {
    void values
    return { where: updateWhere }
  })
  return {
    updateSet,
    dbUpdate: vi.fn(() => ({ set: updateSet })),
    findUser: vi.fn(),
    cleanupDeletedResource: vi.fn(async () => undefined),
    verifyUploadedImages: vi.fn(),
    startEmailChange: vi.fn(async () => undefined),
  }
})

vi.mock('@/db', () => ({
  db: { update: dbUpdate, query: { users: { findFirst: findUser } } },
}))
vi.mock('@/lib/server/cache', () => ({
  invalidateMemberPublicCache: vi.fn(),
}))
vi.mock('@/lib/server/services/admin/deleted-resource-cleanup', () => ({
  cleanupDeletedResource,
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
  setSessionNotificationEmail,
  updateMyProfile,
} from '@/lib/server/services/admin/profile'
import type { Actor } from '@/lib/server/services/admin/types'

const alumnus: Actor = {
  userId: 'me',
  role: 'ALUMNUS',
  scopes: ['gyms:read', 'gyms:write'],
  via: 'mcp',
}

const onWeb = (actor: Actor): Actor => ({
  ...actor,
  scopes: 'session',
  via: 'web',
})

const profileInput = {
  name: 'Me',
  firstName: 'M',
  firstNameKo: '엠',
  lastName: 'E',
  lastNameKo: '이',
  email: 'me@example.com',
  githubId: null,
  instagramId: null,
  linkedInId: null,
  major: null,
  studentId: '',
  telephone: null,
  role: null,
  isForeigner: false,
  profileImage: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  findUser.mockResolvedValue({ email: 'me@example.com', image: null })
  verifyUploadedImages.mockResolvedValue({ ok: true, data: new Map() })
})

describe('profile service', () => {
  it('keeps the verified flag when the email is unchanged apart from case', async () => {
    findUser.mockResolvedValue({ email: 'Me@Example.com', image: null })
    const result = await updateMyProfile(alumnus, profileInput)
    expect(result.ok).toBe(true)
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('email')
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('emailVerified')
  })

  // 바로 쓰면 유일 제약 실패 여부로 그 주소가 가입돼 있는지 드러난다(F70).
  it('does not write a self-entered new email, and asks its owner to confirm it instead', async () => {
    const result = await updateMyProfile(
      onWeb(alumnus),
      { ...profileInput, email: 'Someone.Else@Example.com' },
      { renderedEmail: 'me@example.com' }
    )
    expect(result.ok).toBe(true)
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('email')
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('emailVerified')
    expect(startEmailChange).toHaveBeenCalledWith(
      'me',
      'someone.else@example.com'
    )
  })

  it('writes an address a LEAD set for themselves on the web at once, as verified', async () => {
    const result = await updateMyProfile(
      onWeb({ ...alumnus, role: 'LEAD' }),
      { ...profileInput, email: 'new@example.com' },
      { renderedEmail: 'me@example.com' }
    )
    expect(result.ok).toBe(true)
    expect(updateSet.mock.calls[0]![0]).toMatchObject({
      email: 'new@example.com',
      emailVerified: true,
    })
    expect(startEmailChange).not.toHaveBeenCalled()
  })

  // LEAD의 gyms:write 토큰이 자기 주소를 "확인됨"으로 바꾸면 그 주소의 소셜 로그인이 LEAD 계정에 묶인다.
  it.each(['LEAD', 'ALUMNUS'] as const)(
    'refuses an email change through MCP for a %s',
    async (role) => {
      const result = await updateMyProfile(
        { ...alumnus, role, scopes: ['gyms:read', 'gyms:write', 'gyms:admin'] },
        { ...profileInput, email: 'attacker@example.com' },
        { renderedEmail: 'me@example.com' }
      )
      expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(dbUpdate).not.toHaveBeenCalled()
    }
  )

  it('never writes the email or its verified flag when the input has no email', async () => {
    findUser.mockResolvedValue({ email: 'other@example.com', image: null })
    const { email: _email, ...withoutEmail } = profileInput
    void _email
    const result = await updateMyProfile(
      { ...alumnus, role: 'LEAD' },
      withoutEmail
    )
    expect(result.ok).toBe(true)
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('email')
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('emailVerified')
  })

  it('rejects a stale profile form instead of writing back an address that was replaced', async () => {
    findUser.mockResolvedValue({
      email: 'set-by-lead@example.com',
      image: null,
    })
    const result = await updateMyProfile(onWeb(alumnus), profileInput, {
      renderedEmail: 'me@example.com',
    })
    expect(result).toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('rejects a profile image that was not uploaded through GYMS', async () => {
    const result = await updateMyProfile(alumnus, {
      ...profileInput,
      profileImage: 'https://tracker.example/pixel.png',
    })
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('keeps an existing avatar and accepts a fresh upload', async () => {
    const avatar = 'https://avatars.githubusercontent.com/u/1'
    findUser.mockResolvedValue({ email: 'me@example.com', image: avatar })
    expect(
      (
        await updateMyProfile(alumnus, {
          ...profileInput,
          profileImage: avatar,
        })
      ).ok
    ).toBe(true)
    expect(
      (
        await updateMyProfile(alumnus, {
          ...profileInput,
          profileImage: 'https://cdn.example/users/me/new.png',
        })
      ).ok
    ).toBe(true)
  })

  it('lets an alumnus edit their own profile but never their role', async () => {
    const result = await updateMyProfile(alumnus, {
      name: 'Me',
      firstName: 'M',
      firstNameKo: '엠',
      lastName: 'E',
      lastNameKo: '이',
      email: 'me@example.com',
      githubId: null,
      instagramId: null,
      linkedInId: null,
      major: null,
      studentId: '',
      telephone: '010-1111-2222',
      role: 'LEAD',
      isForeigner: false,
      profileImage: null,
    })
    expect(result).toEqual({ ok: true, data: { id: 'me' } })
    expect(updateSet.mock.calls[0]![0]).not.toHaveProperty('role')
    expect(updateSet.mock.calls[0]![0]).toMatchObject({
      telephone: '01011112222',
    })
  })

  // undefined는 Drizzle이 UPDATE에서 빼므로, 번호를 지워도 예전 번호가 남는다.
  it('clears the phone number when it is removed', async () => {
    const result = await updateMyProfile(alumnus, {
      ...profileInput,
      telephone: '',
    })
    expect(result.ok).toBe(true)
    expect(updateSet.mock.calls[0]![0]).toHaveProperty('telephone', null)
  })

  // 예전 사진은 공개 버킷에 있어 주소를 아는 사람은 계속 내려받을 수 있다.
  it('deletes the old photo when a member removes or replaces it', async () => {
    const oldPhoto = 'https://cdn.example/users/old.png'
    findUser.mockResolvedValue({ email: 'me@example.com', image: oldPhoto })

    const result = await updateMyProfile(alumnus, {
      ...profileInput,
      profileImage: null,
    })

    expect(result.ok).toBe(true)
    expect(cleanupDeletedResource).toHaveBeenCalledWith(
      expect.objectContaining({
        dataType: 'users',
        dataId: 'me',
        mainImage: oldPhoto,
      })
    )
  })

  // 새 사진은 저장할 때 발급된 적 없는 키로 복사된다. 업로드 URL로는 저장된 사진을 바꿀 수 없다.
  it('stores the copy of a new photo, not the URL it was uploaded to', async () => {
    const uploaded = 'https://cdn.example/users/me/uploaded.png'
    const copy = 'https://cdn.example/users/me/copy.png'
    findUser.mockResolvedValue({ email: 'me@example.com', image: null })
    verifyUploadedImages.mockResolvedValue({
      ok: true,
      data: new Map([[uploaded, copy]]),
    })

    const result = await updateMyProfile(alumnus, {
      ...profileInput,
      profileImage: uploaded,
    })

    expect(result.ok).toBe(true)
    expect(updateSet.mock.calls[0]![0]).toMatchObject({ image: copy })
  })

  it('leaves the photo alone when it did not change', async () => {
    const photo = 'https://cdn.example/users/old.png'
    findUser.mockResolvedValue({ email: 'me@example.com', image: photo })

    await updateMyProfile(alumnus, { ...profileInput, profileImage: photo })

    expect(cleanupDeletedResource).not.toHaveBeenCalled()
  })

  it('refuses a new photo whose stored object is not an image', async () => {
    const oldPhoto = 'https://cdn.example/users/old.png'
    const newPhoto = 'https://cdn.example/users/new.png'
    findUser.mockResolvedValue({ email: 'me@example.com', image: oldPhoto })
    verifyUploadedImages.mockResolvedValue({
      ok: false,
      code: 'VALIDATION',
      message: 'not an image',
    })

    await expect(
      updateMyProfile(alumnus, { ...profileInput, profileImage: newPhoto })
    ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
    expect(verifyUploadedImages).toHaveBeenCalledWith(
      [newPhoto],
      [oldPhoto],
      'users'
    )
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('sets the session notification email flag for the caller', async () => {
    await expect(setSessionNotificationEmail(alumnus, false)).resolves.toEqual({
      ok: true,
      data: { sessionNotiEmail: false },
    })
    expect(updateSet).toHaveBeenCalledWith({ sessionNotiEmail: false })
  })

  it('rejects a read-only token', async () => {
    const reader: Actor = { ...alumnus, scopes: ['gyms:read'] }
    await expect(
      setSessionNotificationEmail(reader, true)
    ).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
  })
})
