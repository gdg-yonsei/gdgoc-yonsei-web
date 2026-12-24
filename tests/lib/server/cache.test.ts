import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cacheLifeConfig } from '@/lib/server/cache/policy'

const mockCacheLife = vi.fn()
const mockCacheTag = vi.fn()
const mockRevalidatePath = vi.fn()
const mockRevalidateTag = vi.fn()
const mockUpdateTag = vi.fn()

vi.mock('next/cache', () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
  revalidatePath: mockRevalidatePath,
  revalidateTag: mockRevalidateTag,
  updateTag: mockUpdateTag,
}))

describe('cache utilities', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('applies cache life and de-duplicated tags through cacheQuery', async () => {
    const { cacheQuery } = await import('@/lib/server/cache')

    cacheQuery('projectList', ['project:list:ko', 'project:list:ko', 'home:ko'])

    expect(mockCacheLife).toHaveBeenCalledWith(cacheLifeConfig.projectList)
    expect(mockCacheTag).toHaveBeenCalledWith('project:list:ko', 'home:ko')
  })

  it('revalidates and updates tags with duplicate inputs removed', async () => {
    const { revalidateCacheTags, updateCacheTags } =
      await import('@/lib/server/cache')

    revalidateCacheTags(['member:list:ko', 'member:list:ko', 'home:ko'])
    updateCacheTags(['project:list:en', 'project:list:en', 'home:en'])

    expect(mockRevalidateTag).toHaveBeenCalledWith('member:list:ko', 'max')
    expect(mockRevalidateTag).toHaveBeenCalledWith('home:ko', 'max')
    expect(mockRevalidateTag).toHaveBeenCalledTimes(2)
    expect(mockUpdateTag).toHaveBeenCalledWith('project:list:en')
    expect(mockUpdateTag).toHaveBeenCalledWith('home:en')
    expect(mockUpdateTag).toHaveBeenCalledTimes(2)
  })

  it('invalidates project caches with detail, list, and path updates', async () => {
    const { invalidateProjectPublicCache } = await import('@/lib/server/cache')

    invalidateProjectPublicCache({
      projectId: 'project-1',
      previousGenerationName: '5th',
      nextGenerationName: '6th',
    })

    expect(mockUpdateTag).toHaveBeenCalledWith('project:list:en')
    expect(mockUpdateTag).toHaveBeenCalledWith('project:item:project-1:ko')
    expect(mockUpdateTag).toHaveBeenCalledWith('project:generation:6th:en')
    expect(mockRevalidateTag).toHaveBeenCalledWith('home:ko', 'max')
    expect(mockRevalidateTag).toHaveBeenCalledWith('sitemap:en', 'max')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/en/project')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/ko/project/6th/project-1')
  })

  it('expires every project detail when a member changes', async () => {
    const { invalidateMemberPublicCache } = await import('@/lib/server/cache')

    invalidateMemberPublicCache({ memberId: 'u1', generationNames: ['5th'] })

    // 프로젝트 상세 항목에는 참여자의 이름·사진·GitHub id가 들어 있다.
    expect(mockUpdateTag).toHaveBeenCalledWith('project:items:en')
    expect(mockUpdateTag).toHaveBeenCalledWith('project:items:ko')
    expect(mockUpdateTag).toHaveBeenCalledWith('member:item:u1:en')
  })

  it('expires the details of a deleted generation along with its lists', async () => {
    const { invalidateGenerationPublicCache } =
      await import('@/lib/server/cache')

    invalidateGenerationPublicCache({
      previousGenerationName: '5th',
      projectIds: ['p1', 'p2'],
      sessionIds: ['s1'],
    })

    expect(mockUpdateTag).toHaveBeenCalledWith('project:generation:5th:en')
    for (const tag of [
      'project:item:p1:en',
      'project:item:p2:ko',
      'session:item:s1:en',
      'session:item:s1:ko',
    ]) {
      expect(mockUpdateTag, tag).toHaveBeenCalledWith(tag)
    }
  })

  it('invalidates all public cache surfaces and sitemap path', async () => {
    const { invalidateAllPublicCache } = await import('@/lib/server/cache')

    invalidateAllPublicCache()

    expect(mockUpdateTag).toHaveBeenCalledWith('generation:list:en')
    expect(mockUpdateTag).toHaveBeenCalledWith('session:list:ko')
    expect(mockUpdateTag).toHaveBeenCalledWith('home:en')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/en/')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/ko/calendar')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/sitemap.xml')
    // 상세는 id를 읽지 않고 공용 태그로 오래된 것으로 표시한다.
    expect(mockRevalidateTag).toHaveBeenCalledWith('project:items:en', 'max')
    expect(mockRevalidateTag).toHaveBeenCalledWith('session:items:ko', 'max')
  })

  it('tags query results after the fact, 128 tags per cacheTag call', async () => {
    const { tagQuery } = await import('@/lib/server/cache')

    tagQuery([
      ...Array.from({ length: 130 }, (_, index) => `tag:${index}`),
      'tag:0',
    ])

    expect(mockCacheTag).toHaveBeenCalledTimes(2)
    expect(mockCacheTag.mock.calls[0]).toHaveLength(128)
    expect(mockCacheTag.mock.calls[1]).toEqual(['tag:128', 'tag:129'])
  })
})
