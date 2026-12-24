import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  loadAccessibleGenerations,
  dbInsert,
  getGenerations,
  dbDelete,
  dbSelect,
  findGeneration,
  findProjects,
  invalidateGenerationPublicCache,
  cleanupDeletedResource,
} = vi.hoisted(() => ({
  loadAccessibleGenerations: vi.fn(),
  dbInsert: vi.fn(),
  getGenerations: vi.fn(),
  dbDelete: vi.fn(),
  dbSelect: vi.fn(),
  findGeneration: vi.fn(),
  findProjects: vi.fn(),
  invalidateGenerationPublicCache: vi.fn(),
  cleanupDeletedResource: vi.fn(),
}))

vi.mock('@/db', () => ({
  db: {
    insert: dbInsert,
    delete: dbDelete,
    select: dbSelect,
    query: {
      generations: { findFirst: findGeneration },
      projects: { findMany: findProjects },
    },
  },
}))
vi.mock('@/lib/server/services/admin/deleted-resource-cleanup', () => ({
  cleanupDeletedResource,
}))
vi.mock('@/lib/server/services/admin/authorize', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/services/admin/authorize')
  >()),
  loadAccessibleGenerations,
}))
vi.mock('@/lib/server/fetcher/admin/get-generations', () => ({
  getGenerations,
}))
vi.mock('@/lib/server/cache', () => ({
  invalidateGenerationPublicCache,
}))

import {
  createGeneration,
  deleteGeneration,
  listGenerations,
} from '@/lib/server/services/admin/generations'
import type { Actor } from '@/lib/server/services/admin/types'

const all = ['gyms:read', 'gyms:write', 'gyms:admin'] as const

beforeEach(() => vi.clearAllMocks())

describe('generations service', () => {
  it('forbids CORE from creating a generation', async () => {
    const core: Actor = {
      userId: 'c',
      role: 'CORE',
      scopes: [...all],
      via: 'mcp',
    }
    await expect(
      createGeneration(core, {
        name: '13th',
        startDate: '2027-01-01',
        endDate: null,
      })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(dbInsert).not.toHaveBeenCalled()
  })

  it('lists only accessible generations for a MEMBER', async () => {
    const member: Actor = {
      userId: 'm',
      role: 'MEMBER',
      scopes: ['gyms:read'],
      via: 'mcp',
    }
    loadAccessibleGenerations.mockResolvedValue([{ id: 12, name: '12th' }])
    getGenerations.mockResolvedValue([
      { id: 12, name: '12th', startDate: '2026-03-01', endDate: null },
      { id: 11, name: '11th', startDate: '2025-03-01', endDate: '2026-02-28' },
    ])
    await expect(listGenerations(member)).resolves.toEqual({
      ok: true,
      data: [{ id: 12, name: '12th', startDate: '2026-03-01', endDate: null }],
    })
  })

  it('cleans up the projects and sessions a deleted generation takes with it', async () => {
    const lead: Actor = {
      userId: 'l',
      role: 'LEAD',
      scopes: [...all],
      via: 'web',
    }
    const order: string[] = []
    findGeneration.mockResolvedValue({ name: '5th' })
    findProjects.mockResolvedValue([
      { id: 'p1', images: ['projects/a.png'], mainImage: 'projects/m1.png' },
      { id: 'p2', images: [], mainImage: '/project-default.png' },
    ])
    dbSelect.mockReturnValue({
      from: () => ({
        innerJoin: () => ({ where: async () => [{ id: 's1' }, { id: 's2' }] }),
      }),
    })
    dbDelete.mockReturnValue({
      where: async () => {
        order.push('delete')
      },
    })
    invalidateGenerationPublicCache.mockImplementation(() => {
      order.push('invalidate')
    })
    cleanupDeletedResource.mockImplementation(
      async ({ dataId }: { dataId: string }) => {
        order.push(`cleanup:${dataId}`)
      }
    )

    await expect(deleteGeneration(lead, 5)).resolves.toEqual({
      ok: true,
      data: { id: 5 },
    })

    // DB cascade가 프로젝트를 지우고 세션의 파트를 비우므로, 삭제 전에 읽은 id로 캐시와 이미지를 정리한다.
    expect(invalidateGenerationPublicCache).toHaveBeenCalledWith({
      previousGenerationName: '5th',
      projectIds: ['p1', 'p2'],
      sessionIds: ['s1', 's2'],
    })
    expect(cleanupDeletedResource).toHaveBeenCalledTimes(2)
    expect(cleanupDeletedResource).toHaveBeenCalledWith(
      expect.objectContaining({
        dataType: 'projects',
        dataId: 'p1',
        images: ['projects/a.png'],
        mainImage: 'projects/m1.png',
      })
    )
    expect(order).toEqual(['delete', 'invalidate', 'cleanup:p1', 'cleanup:p2'])
  })
})
