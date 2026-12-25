import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  findPart,
  findUsers,
  canAccessGeneration,
  loadAccessibleGenerations,
  dbUpdate,
  dbDelete,
  dbInsert,
} = vi.hoisted(() => ({
  findPart: vi.fn(),
  findUsers: vi.fn(),
  canAccessGeneration: vi.fn(),
  loadAccessibleGenerations: vi.fn(),
  dbUpdate: vi.fn(),
  dbDelete: vi.fn(),
  dbInsert: vi.fn(),
}))

vi.mock('@/db', () => ({
  db: {
    query: {
      parts: { findFirst: findPart },
      users: { findMany: findUsers },
    },
    update: dbUpdate,
    delete: dbDelete,
    insert: dbInsert,
    // 조건이 깨지면 batch를 되돌리는 문장. 동작은 part-membership.test.ts가 D1로 검증한다.
    select: () => ({ from: () => undefined }),
    batch: async (statements: unknown[]) => Promise.all(statements),
  },
}))
vi.mock('@/lib/server/services/admin/authorize', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/services/admin/authorize')
  >()),
  canAccessGeneration,
  loadAccessibleGenerations,
}))
vi.mock('@/lib/server/cache', () => ({
  invalidatePartPublicCache: vi.fn(),
}))
vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNameById: vi.fn(async () => ({ name: '9th' })),
  getGenerationNameForPartId: vi.fn(async () => '9th'),
}))

import {
  createPart,
  deletePart,
  updatePart,
} from '@/lib/server/services/admin/parts'
import type { Actor } from '@/lib/server/services/admin/types'

const core: Actor = {
  userId: 'c',
  role: 'CORE',
  scopes: ['gyms:read', 'gyms:write', 'gyms:admin'],
  via: 'mcp',
}
const validPart = {
  name: 'Web',
  description: null,
  generationId: 9,
  membersList: [],
  doubleBoardMembersList: [],
  version: 'new',
}

const lead: Actor = { ...core, userId: 'l', role: 'LEAD' }

// 후보 멤버 조회 결과. generations는 그 멤버가 이미 속한 기수다.
const candidate = (id: string, role: string, generations: number[] = []) => ({
  id,
  role,
  usersToParts: generations.map((generationsId) => ({
    part: { generationsId },
  })),
})

const insertedMemberships = vi.fn(async (rows: unknown[]) => {
  void rows
})

beforeEach(() => {
  vi.clearAllMocks()
  canAccessGeneration.mockResolvedValue(true)
  // 요청자(CORE)는 9기에만 속한다.
  loadAccessibleGenerations.mockResolvedValue([{ id: 9, name: '9th' }])
  findUsers.mockResolvedValue([])
  dbUpdate.mockReturnValue({
    set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
  })
  dbDelete.mockReturnValue({ where: vi.fn(async () => undefined) })
  dbInsert.mockReturnValue({
    values: (rows: unknown) =>
      Array.isArray(rows)
        ? insertedMemberships(rows)
        : { returning: async () => [{ id: 7 }] },
  })
})

describe('parts service', () => {
  it('forbids CORE from updating a part of another generation', async () => {
    findPart.mockResolvedValue({ generationsId: 9, usersToParts: [] })
    canAccessGeneration.mockResolvedValue(false)
    await expect(updatePart(core, 3, validPart)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('forbids CORE from deleting parts (LEAD only)', async () => {
    await expect(deletePart(core, 3)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(dbDelete).not.toHaveBeenCalled()
  })

  it('returns NOT_FOUND for an unknown part', async () => {
    findPart.mockResolvedValue(undefined)
    await expect(updatePart(core, 3, validPart)).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  // 소속(users_to_parts)이 연락처 공개와 CORE의 수정 범위를 정하므로, CORE가 남을 자기 파트에 넣으면
  // 그 사람의 전화번호·학번을 보고 프로필을 고칠 수 있게 된다.
  describe('who may be added to a part', () => {
    it('forbids CORE from adding a member of a generation they do not share', async () => {
      findPart.mockResolvedValue({ generationsId: 9, usersToParts: [] })
      findUsers.mockResolvedValue([candidate('outsider', 'MEMBER', [5])])

      await expect(
        updatePart(core, 3, {
          ...validPart,
          doubleBoardMembersList: ['outsider'],
        })
      ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(dbUpdate).not.toHaveBeenCalled()
      expect(dbDelete).not.toHaveBeenCalled()
      expect(dbInsert).not.toHaveBeenCalled()
    })

    it('forbids CORE from enrolling an outsider in a new part', async () => {
      findUsers.mockResolvedValue([candidate('outsider', 'LEAD', [5])])

      await expect(
        createPart(core, { ...validPart, membersList: ['outsider'] })
      ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
      expect(dbInsert).not.toHaveBeenCalled()
    })

    it('lets CORE add members of a shared generation and members without any generation', async () => {
      findPart.mockResolvedValue({ generationsId: 9, usersToParts: [] })
      findUsers.mockResolvedValue([
        candidate('same', 'MEMBER', [5, 9]),
        candidate('new', 'ALUMNUS'),
      ])

      await expect(
        updatePart(core, 3, {
          ...validPart,
          membersList: ['same'],
          doubleBoardMembersList: ['new'],
        })
      ).resolves.toEqual({ ok: true, data: { id: 3 } })
      expect(insertedMemberships).toHaveBeenCalledWith([
        { userId: 'same', partId: 3, userType: 'Primary' },
        { userId: 'new', partId: 3, userType: 'Secondary' },
      ])
    })

    it('keeps people who are already in the part without checking them again', async () => {
      findPart.mockResolvedValue({
        generationsId: 9,
        usersToParts: [{ userId: 'veteran', userType: 'Primary' }],
      })

      await expect(
        updatePart(core, 3, { ...validPart, membersList: ['veteran'] })
      ).resolves.toEqual({ ok: true, data: { id: 3 } })
      expect(findUsers).not.toHaveBeenCalled()
      expect(insertedMemberships).toHaveBeenCalledWith([
        { userId: 'veteran', partId: 3, userType: 'Primary' },
      ])
    })

    it('lets a LEAD add an approved member of any generation', async () => {
      findUsers.mockResolvedValue([candidate('outsider', 'MEMBER', [5])])

      await expect(
        createPart(lead, { ...validPart, membersList: ['outsider'] })
      ).resolves.toEqual({ ok: true, data: { id: 7 } })
      expect(insertedMemberships).toHaveBeenCalledWith([
        // 새 파트의 ID는 DB 안에서 고른다. 값은 part-membership.test.ts가 D1로 확인한다.
        {
          userId: 'outsider',
          partId: expect.anything(),
          userType: 'Primary',
        },
      ])
    })

    it.each([
      ['an UNVERIFIED account', [candidate('pending', 'UNVERIFIED')]],
      ['an unknown id', []],
    ])('lets nobody add %s, not even a LEAD', async (_label, found) => {
      findUsers.mockResolvedValue(found)

      await expect(
        createPart(lead, { ...validPart, membersList: ['pending'] })
      ).resolves.toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(dbInsert).not.toHaveBeenCalled()
    })
  })
})
