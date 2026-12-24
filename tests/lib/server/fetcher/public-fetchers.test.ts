import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockCacheQuery = vi.fn()
const mockTagQuery = vi.fn()
const mockSessionsFindMany = vi.fn()
const mockSessionsFindFirst = vi.fn()
const mockProjectsFindMany = vi.fn()
const mockProjectsFindFirst = vi.fn()
const mockGenerationsFindFirst = vi.fn()
const mockSelect = vi.fn()

const mockDb = {
  query: {
    sessions: {
      findMany: mockSessionsFindMany,
      findFirst: mockSessionsFindFirst,
    },
    projects: {
      findMany: mockProjectsFindMany,
      findFirst: mockProjectsFindFirst,
    },
    generations: {
      findFirst: mockGenerationsFindFirst,
    },
  },
  select: mockSelect,
}

vi.mock('@/db', () => ({
  db: mockDb,
}))

vi.mock('@/lib/server/cache', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/server/cache')>(
      '@/lib/server/cache'
    )

  return {
    ...actual,
    cacheQuery: mockCacheQuery,
    tagQuery: mockTagQuery,
  }
})

function createSelectChainWithOrderByResult(result: unknown) {
  const chain = {
    from: vi.fn(() => chain),
    innerJoin: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(async () => result),
  }

  return chain
}

/** `getProjectShowcase()`가 읽는 행. 상세 조회는 이 목록에 있는 id만 받는다. */
function showcaseRow(id: string, generation = '25-26') {
  return {
    id,
    name: `Project ${id}`,
    nameKo: null,
    description: 'desc',
    descriptionKo: null,
    mainImage: '/project-default.png',
    repoUrl: null,
    demoUrl: null,
    createdAt: new Date('2025-03-01T00:00:00.000Z'),
    updatedAt: new Date('2025-04-01T00:00:00.000Z'),
    generation: { id: 1, name: generation, startDate: '2025-03-01' },
    projectsToTags: [],
    usersToProjects: [],
  }
}

function createSelectChainWithJoinResult(result: unknown) {
  const chain = {
    from: vi.fn(() => chain),
    innerJoin: vi.fn(async () => result),
  }

  return chain
}

describe('public queries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shares generation summaries across locales with both invalidation tags', async () => {
    const mockOrderBy = vi.fn().mockResolvedValue([
      { id: 2, name: '2nd' },
      { id: 3, name: '3rd' },
    ])
    const mockFrom = vi.fn().mockReturnValue({ orderBy: mockOrderBy })
    mockSelect.mockReturnValue({ from: mockFrom })

    const { getGenerationSummaries } =
      await import('@/lib/server/queries/public/generations')

    const result = await getGenerationSummaries()

    expect(result).toEqual([
      { id: 2, name: '2nd' },
      { id: 3, name: '3rd' },
    ])
    expect(mockCacheQuery).toHaveBeenCalledWith('generationIndex', [
      'generation:list:en',
      'generation:list:ko',
    ])
    expect(mockSelect).toHaveBeenCalledTimes(1)
    expect(mockFrom).toHaveBeenCalledTimes(1)
    expect(mockOrderBy).toHaveBeenCalledTimes(1)
  })

  it('fetches projects list with generation metadata only', async () => {
    const createdAt = new Date('2026-01-01T00:00:00.000Z')
    const updatedAt = new Date('2026-01-02T00:00:00.000Z')
    const chain = createSelectChainWithJoinResult([
      {
        id: 'project-1',
        createdAt,
        updatedAt,
        generationName: '5th',
      },
    ])
    mockSelect.mockReturnValue(chain)

    const { getProjects } = await import('@/lib/server/queries/public/projects')

    const result = await getProjects()

    expect(result).toEqual([
      {
        id: 'project-1',
        createdAt,
        updatedAt,
        generation: {
          name: '5th',
        },
      },
    ])
    expect(mockCacheQuery).toHaveBeenCalledWith('projectList', [
      'project:list:en',
      'project:list:ko',
    ])
    expect(chain.innerJoin).toHaveBeenCalledTimes(1)
  })

  it('fetches project detail with contributor relation', async () => {
    const projectId = '4ef0a326-52ec-4da5-b204-9a67c7332a0f'
    mockProjectsFindMany.mockResolvedValue([showcaseRow(projectId)])
    mockProjectsFindFirst.mockResolvedValue({ id: projectId })
    const { getProjectById } =
      await import('@/lib/server/queries/public/projects')

    const result = await getProjectById(projectId)

    expect(result).toEqual({ id: projectId })
    expect(mockCacheQuery).toHaveBeenCalledWith('projectDetail', [
      `project:item:${projectId}:en`,
      'project:items:en',
      `project:item:${projectId}:ko`,
      'project:items:ko',
    ])
    expect(mockProjectsFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        columns: expect.objectContaining({
          content: true,
          contentKo: true,
          images: true,
          mainImage: true,
          repoUrl: true,
          demoUrl: true,
        }),
        where: expect.anything(),
        with: {
          generation: {
            columns: { id: true, name: true, startDate: true },
          },
          projectsToTags: {
            columns: { tagId: true },
            with: { tag: { columns: { name: true } } },
          },
          usersToProjects: {
            columns: { userId: true },
            with: {
              user: {
                columns: {
                  id: true,
                  name: true,
                  firstName: true,
                  firstNameKo: true,
                  lastName: true,
                  lastNameKo: true,
                  isForeigner: true,
                  image: true,
                  githubId: true,
                },
              },
            },
          },
        },
      })
    )
  })

  it('rejects a malformed project id before querying Postgres', async () => {
    const { getProjectById } =
      await import('@/lib/server/queries/public/projects')

    await expect(getProjectById('not-a-uuid')).resolves.toBeUndefined()
    expect(mockProjectsFindFirst).not.toHaveBeenCalled()
    expect(mockCacheQuery).not.toHaveBeenCalled()
  })

  it('does not create a detail cache entry for a project id that is not in the cached list', async () => {
    mockProjectsFindMany.mockResolvedValue([
      showcaseRow('4ef0a326-52ec-4da5-b204-9a67c7332a0f'),
    ])
    const { getProjectById } =
      await import('@/lib/server/queries/public/projects')

    await expect(
      getProjectById('00000000-0000-4000-8000-000000000000')
    ).resolves.toBeUndefined()
    expect(mockProjectsFindFirst).not.toHaveBeenCalled()
    expect(mockCacheQuery).not.toHaveBeenCalledWith(
      'projectDetail',
      expect.anything()
    )
  })

  it('reads an upper-case project id under the canonical lower-case key and tag', async () => {
    const projectId = '4ef0a326-52ec-4da5-b204-9a67c7332a0f'
    mockProjectsFindMany.mockResolvedValue([showcaseRow(projectId)])
    mockProjectsFindFirst.mockResolvedValue({ id: projectId })
    const { getProjectById } =
      await import('@/lib/server/queries/public/projects')

    await expect(getProjectById(projectId.toUpperCase())).resolves.toEqual({
      id: projectId,
    })
    expect(mockCacheQuery).toHaveBeenCalledWith('projectDetail', [
      `project:item:${projectId}:en`,
      'project:items:en',
      `project:item:${projectId}:ko`,
      'project:items:ko',
    ])
  })

  it('does not create generation cache entries for an unknown generation name', async () => {
    const mockOrderBy = vi.fn().mockResolvedValue([{ id: 2, name: '25-26' }])
    mockSelect.mockReturnValue({
      from: vi.fn().mockReturnValue({ orderBy: mockOrderBy }),
    })
    const { getGenerationProjectShowcase } =
      await import('@/lib/server/queries/public/projects')
    const { getGenerationSessionArchive } =
      await import('@/lib/server/queries/public/sessions')

    await expect(getGenerationProjectShowcase('made-up')).resolves.toEqual([])
    await expect(
      getGenerationSessionArchive('2026-03-07T00:00:00.000Z', 'made-up')
    ).resolves.toEqual([])
    expect(mockProjectsFindMany).not.toHaveBeenCalled()
    expect(mockCacheQuery).toHaveBeenCalledTimes(2)
    expect(mockCacheQuery).toHaveBeenCalledWith(
      'generationIndex',
      expect.anything()
    )
  })

  it('shares visible session detail data across locales', async () => {
    const sessionId = '6bf4a326-52ec-4da5-b204-9a67c7332a0f'
    mockSelect.mockReturnValue(
      createSelectChainWithOrderByResult([
        { id: sessionId, generationName: '25-26' },
      ])
    )
    mockSessionsFindFirst.mockResolvedValue({ id: sessionId })
    const { getSessionById } =
      await import('@/lib/server/queries/public/sessions')

    const result = await getSessionById(sessionId, '2026-03-07T00:00:00.000Z')

    expect(result).toEqual({ id: sessionId })
    expect(mockCacheQuery).toHaveBeenCalledWith('sessionDetail', [
      `session:item:${sessionId}:en`,
      'session:items:en',
      `session:item:${sessionId}:ko`,
      'session:items:ko',
    ])
    expect(mockSessionsFindFirst).toHaveBeenCalledTimes(1)
    expect(mockSessionsFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        columns: expect.objectContaining({
          category: true,
          id: true,
          images: true,
          locationKo: true,
        }),
      })
    )
    expect(mockSessionsFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        columns: expect.objectContaining({ type: true }),
        with: {
          part: {
            columns: { id: true, name: true },
            with: { generation: { columns: { id: true, name: true } } },
          },
        },
      })
    )
  })

  it('does not create a detail cache entry for a session that is not in the public archive', async () => {
    const sessionId = '6bf4a326-52ec-4da5-b204-9a67c7332a0f'
    mockSelect.mockReturnValue(
      createSelectChainWithOrderByResult([
        { id: sessionId, generationName: '25-26' },
      ])
    )
    mockSessionsFindFirst.mockResolvedValue({ id: sessionId })
    const { getSessionById } =
      await import('@/lib/server/queries/public/sessions')

    await expect(
      getSessionById(
        '00000000-0000-4000-8000-000000000000',
        '2026-03-07T00:00:00.000Z'
      )
    ).resolves.toBeUndefined()
    expect(mockSessionsFindFirst).not.toHaveBeenCalled()

    await expect(
      getSessionById(sessionId.toUpperCase(), '2026-03-07T00:00:00.000Z')
    ).resolves.toEqual({ id: sessionId })
    expect(mockCacheQuery).toHaveBeenCalledWith('sessionDetail', [
      `session:item:${sessionId}:en`,
      'session:items:en',
      `session:item:${sessionId}:ko`,
      'session:items:ko',
    ])
  })

  it('rejects a malformed session id before querying Postgres', async () => {
    const { getSessionById } =
      await import('@/lib/server/queries/public/sessions')

    await expect(
      getSessionById('not-a-uuid', '2026-03-07T00:00:00.000Z')
    ).resolves.toBeUndefined()
    expect(mockSessionsFindFirst).not.toHaveBeenCalled()
    expect(mockCacheQuery).not.toHaveBeenCalled()
  })

  it('fetches published sessions for sitemap in one query', async () => {
    const chain = createSelectChainWithOrderByResult([
      { id: 'session-1', generationName: '6th' },
    ])
    mockSelect.mockReturnValue(chain)

    const { getPublishedSessionsForSitemap } =
      await import('@/lib/server/queries/public/sessions')

    const result = await getPublishedSessionsForSitemap(
      '2026-03-07T00:00:00.000Z'
    )

    expect(result).toEqual([{ id: 'session-1', generationName: '6th' }])
    expect(mockCacheQuery).toHaveBeenCalledWith('sitemap', [
      'session:list:en',
      'session:list:ko',
    ])
    expect(chain.leftJoin).toHaveBeenCalledTimes(2)
    expect(chain.where).toHaveBeenCalledTimes(1)
  })

  it('fetches a minimal member directory shared across locales', async () => {
    mockGenerationsFindFirst.mockResolvedValue({ name: '7th', parts: [] })
    const { getMembersByGeneration } =
      await import('@/lib/server/queries/public/members')

    const result = await getMembersByGeneration('7th')

    expect(result).toEqual({ name: '7th', parts: [] })
    expect(mockCacheQuery).toHaveBeenCalledWith('memberDirectory', [
      'member:list:en',
      'member:generation:7th:en',
      'member:list:ko',
      'member:generation:7th:ko',
    ])
    expect(mockGenerationsFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        with: {
          parts: expect.objectContaining({
            with: {
              usersToParts: expect.objectContaining({
                with: {
                  user: {
                    columns: expect.not.objectContaining({
                      studentId: true,
                      telephone: true,
                    }),
                  },
                },
              }),
            },
          }),
        },
      })
    )
    // 로그인 이메일은 비로그인 방문자에게 내보내지 않는다.
    const userColumns =
      mockGenerationsFindFirst.mock.calls[0]![0].with.parts.with.usersToParts
        .with.user.columns
    expect(userColumns).not.toHaveProperty('email')
  })

  it('builds one bilingual session archive and tags every generation it contains', async () => {
    const row = (id: string, generationName: string) => ({
      id,
      name: `Session ${id}`,
      nameKo: `세션 ${id}`,
      category: 'tech_talk',
      type: 'General Session',
      mainImage: '/session-default.png',
      startAt: new Date('2025-11-04T19:00:00.000Z'),
      endAt: new Date('2025-11-04T21:00:00.000Z'),
      location: null,
      locationKo: null,
      createdAt: new Date('2025-10-01T00:00:00.000Z'),
      updatedAt: new Date('2025-10-01T00:00:00.000Z'),
      partName: 'Cloud',
      generationName,
      generationStartDate: '2025-03-01',
    })
    const chain = createSelectChainWithOrderByResult([
      row('s1', '25-26'),
      row('s2', '24-25'),
      row('s3', '25-26'),
    ])
    mockSelect.mockReturnValue(chain)

    const { getSessionArchive } =
      await import('@/lib/server/queries/public/sessions')
    const result = await getSessionArchive('2026-03-07T00:00:00.000Z')

    expect(result.map((session) => session.id)).toEqual(['s1', 's2', 's3'])
    expect(mockCacheQuery).toHaveBeenCalledWith('sessionList', [
      'session:list:en',
      'session:list:ko',
    ])
    expect(mockTagQuery).toHaveBeenCalledWith([
      'generation:list:en',
      'session:generation:25-26:en',
      'session:generation:24-25:en',
      'generation:list:ko',
      'session:generation:25-26:ko',
      'session:generation:24-25:ko',
    ])
    expect(chain.innerJoin).toHaveBeenCalledTimes(2)
    expect(chain.where).toHaveBeenCalledTimes(1)
  })

  it('builds one project showcase and tags every generation it contains', async () => {
    const projectRow = (id: string, generation: string, startDate: string) => ({
      id,
      name: `Project ${id}`,
      nameKo: null,
      description: 'desc',
      descriptionKo: null,
      mainImage: '/project-default.png',
      repoUrl: null,
      demoUrl: null,
      createdAt: new Date('2025-03-01T00:00:00.000Z'),
      updatedAt: new Date('2025-04-01T00:00:00.000Z'),
      generation: { id: 1, name: generation, startDate },
      projectsToTags: [{ tagId: 1, tag: { name: 'Go' } }],
      usersToProjects: [],
    })
    mockProjectsFindMany.mockResolvedValue([
      projectRow('p1', '25-26', '2025-03-01'),
      projectRow('p2', '24-25', '2024-03-01'),
    ])

    const { getProjectShowcase } =
      await import('@/lib/server/queries/public/projects')
    const result = await getProjectShowcase()

    expect(result.map((project) => [project.id, project.tags])).toEqual([
      ['p1', ['Go']],
      ['p2', ['Go']],
    ])
    expect(mockCacheQuery).toHaveBeenCalledWith('projectList', [
      'project:list:en',
      'project:list:ko',
    ])
    expect(mockTagQuery).toHaveBeenCalledWith([
      'generation:list:en',
      'project:generation:25-26:en',
      'project:generation:24-25:en',
      'generation:list:ko',
      'project:generation:25-26:ko',
      'project:generation:24-25:ko',
    ])
  })
})
