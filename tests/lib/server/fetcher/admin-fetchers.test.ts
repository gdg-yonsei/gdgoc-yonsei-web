import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGenerationsFindMany = vi.fn()
const mockProjectsFindMany = vi.fn()
const mockProjectsFindFirst = vi.fn()
const mockPartsFindMany = vi.fn()
const mockPartsFindFirst = vi.fn()
const mockSessionsFindFirst = vi.fn()
const mockUsersFindFirst = vi.fn()

const mockSelect = vi.fn()
const mockSelectDistinctOn = vi.fn()

const mockDb = {
  select: mockSelect,
  selectDistinctOn: mockSelectDistinctOn,
  query: {
    generations: {
      findMany: mockGenerationsFindMany,
      findFirst: vi.fn(),
    },
    projects: {
      findMany: mockProjectsFindMany,
      findFirst: mockProjectsFindFirst,
    },
    parts: {
      findMany: mockPartsFindMany,
      findFirst: mockPartsFindFirst,
    },
    sessions: {
      findFirst: mockSessionsFindFirst,
    },
    users: {
      findFirst: mockUsersFindFirst,
    },
  },
}

vi.mock('@/db', () => ({
  db: mockDb,
}))

function createSelectChainWithOrderByResult(result: unknown) {
  const chain = {
    from: vi.fn(() => chain),
    innerJoin: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    where: vi.fn(() => chain),
    groupBy: vi.fn(() => chain),
    orderBy: vi.fn(async () => result),
  }

  return chain
}

function createDistinctOnChainWithOrderByResult(result: unknown) {
  const chain = {
    from: vi.fn(() => chain),
    innerJoin: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    where: vi.fn(() => chain),
    orderBy: vi.fn(async () => result),
  }

  return chain
}

function createSelectChainWithLimitResult(result: unknown) {
  const chain = {
    from: vi.fn(() => chain),
    where: vi.fn(() => chain),
    leftJoin: vi.fn(() => chain),
    orderBy: vi.fn(() => chain),
    limit: vi.fn(async () => result),
  }

  return chain
}

describe('admin fetchers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('fetches generations in descending id order without cache', async () => {
    const rows = [{ id: 2, name: '2nd' }]
    const orderBy = vi.fn().mockResolvedValue(rows)
    const from = vi.fn().mockReturnValue({ orderBy })
    mockSelect.mockReturnValue({ from })

    const { getGenerations } =
      await import('@/lib/server/fetcher/admin/get-generations')

    await expect(getGenerations()).resolves.toEqual(rows)
    expect(mockSelect).toHaveBeenCalledTimes(1)
    expect(orderBy).toHaveBeenCalledTimes(1)
  })

  it('maps project list items with generation metadata', async () => {
    const createdAt = new Date('2025-01-01T00:00:00.000Z')
    const updatedAt = new Date('2025-01-02T00:00:00.000Z')

    mockProjectsFindMany.mockResolvedValue([
      {
        id: 'project-1',
        name: 'Project One',
        nameKo: '프로젝트 원',
        mainImage: '/project.png',
        createdAt,
        updatedAt,
        generationId: 11,
        generation: {
          name: '11th',
        },
      },
    ])

    const { getProjects } =
      await import('@/lib/server/fetcher/admin/get-projects')

    await expect(getProjects({ kind: 'all' })).resolves.toEqual([
      {
        id: 'project-1',
        name: 'Project One',
        nameKo: '프로젝트 원',
        mainImage: '/project.png',
        createdAt,
        updatedAt,
        generationId: 11,
        generationName: '11th',
      },
    ])
    expect(mockProjectsFindMany).toHaveBeenCalledTimes(1)
  })

  it('maps parts into flat list items with member counts', async () => {
    const chain = createSelectChainWithOrderByResult([
      {
        id: 5,
        name: 'Frontend',
        description: 'UI work',
        displayOrder: 1,
        memberCount: 2,
        generationId: 11,
        generationName: '11th',
      },
    ])
    mockSelect.mockReturnValue(chain)

    const { getParts } = await import('@/lib/server/fetcher/admin/get-parts')

    await expect(getParts({ kind: 'all' })).resolves.toEqual([
      {
        id: 5,
        name: 'Frontend',
        description: 'UI work',
        displayOrder: 1,
        memberCount: 2,
        generationId: 11,
        generationName: '11th',
      },
    ])
    expect(chain.leftJoin).toHaveBeenCalledTimes(2)
    expect(chain.groupBy).toHaveBeenCalledTimes(1)
  })

  it('fetches admin members scoped by generation and keeps one row per user per generation', async () => {
    const chain = createDistinctOnChainWithOrderByResult([
      {
        id: 'user-2',
        name: 'Beta',
        part: 'Backend',
        generationId: 10,
        generation: '10th',
        role: 'MEMBER',
        firstName: 'Beta',
        firstNameKo: '베타',
        lastName: 'Park',
        lastNameKo: '박',
        image: null,
        isForeigner: false,
      },
      {
        id: 'user-1',
        name: 'Alpha',
        part: 'Frontend',
        generationId: 11,
        generation: '11th',
        role: 'CORE',
        firstName: 'Alpha',
        firstNameKo: '알파',
        lastName: 'Kim',
        lastNameKo: '김',
        image: null,
        isForeigner: false,
      },
    ])
    mockSelectDistinctOn.mockReturnValue(chain)

    const { getMembers } =
      await import('@/lib/server/fetcher/admin/get-members')
    const result = await getMembers({ kind: 'all' })

    expect(result).toEqual([
      expect.objectContaining({
        id: 'user-1',
        generationId: 11,
        part: 'Frontend',
      }),
      expect.objectContaining({
        id: 'user-2',
        generationId: 10,
        part: 'Backend',
      }),
    ])
    expect(chain.from).toHaveBeenCalledTimes(1)
    expect(chain.leftJoin).toHaveBeenCalledTimes(3)
  })

  it('fetches sessions as flat list items with part and generation data', async () => {
    const chain = createSelectChainWithOrderByResult([
      {
        id: 'session-1',
        name: 'Session One',
        nameKo: '세션 원',
        mainImage: '/session.png',
        startAt: new Date('2025-01-01T10:00:00.000Z'),
        endAt: new Date('2025-01-01T11:00:00.000Z'),
        partId: 7,
        partName: 'Frontend',
        generationId: 11,
        generationName: '11th',
      },
    ])
    mockSelect.mockReturnValue(chain)

    const { getSessions } =
      await import('@/lib/server/fetcher/admin/get-sessions')

    await expect(getSessions({ kind: 'all' })).resolves.toEqual([
      expect.objectContaining({
        id: 'session-1',
        partName: 'Frontend',
        generationName: '11th',
      }),
    ])
    // partId가 nullable이라 left join으로 파트가 삭제된 세션도 목록에 남긴다.
    expect(chain.leftJoin).toHaveBeenCalledTimes(2)
    expect(chain.innerJoin).not.toHaveBeenCalled()
  })

  // 범위 null은 "접근할 수 있는 기수가 없음"이다. 전체 조회는 { kind: 'all' }을 명시해야 한다.
  it('returns nothing and runs no query when the scope is null', async () => {
    const { getMembers } =
      await import('@/lib/server/fetcher/admin/get-members')
    const { getParts } = await import('@/lib/server/fetcher/admin/get-parts')
    const { getProjects } =
      await import('@/lib/server/fetcher/admin/get-projects')
    const { getSessions } =
      await import('@/lib/server/fetcher/admin/get-sessions')

    await expect(getMembers(null)).resolves.toEqual([])
    await expect(getParts(null)).resolves.toEqual([])
    await expect(getProjects(null)).resolves.toEqual([])
    await expect(getSessions(null)).resolves.toEqual([])

    expect(mockSelect).not.toHaveBeenCalled()
    expect(mockSelectDistinctOn).not.toHaveBeenCalled()
    expect(mockProjectsFindMany).not.toHaveBeenCalled()
  })

  it('fetches generation detail by id without cache', async () => {
    mockDb.query.generations.findFirst = vi
      .fn()
      .mockResolvedValue({ id: 10, name: '10th' })

    const { getGeneration } =
      await import('@/lib/server/fetcher/admin/get-generation')

    await expect(getGeneration(10)).resolves.toEqual({ id: 10, name: '10th' })
    expect(mockDb.query.generations.findFirst).toHaveBeenCalledTimes(1)
  })

  it('fetches project detail and returns first matched result', async () => {
    const projectId = '00000000-0000-4000-8000-000000000001'
    mockProjectsFindFirst.mockResolvedValue({ id: projectId, name: 'First' })

    const { getProject } =
      await import('@/lib/server/fetcher/admin/get-project')
    const result = await getProject(projectId)

    expect(result).toEqual({ id: projectId, name: 'First' })
    expect(mockProjectsFindFirst).toHaveBeenCalledTimes(1)
  })

  it('returns undefined for a non-uuid project id without hitting the db', async () => {
    const { getProject } =
      await import('@/lib/server/fetcher/admin/get-project')

    await expect(getProject('project-1')).resolves.toBeUndefined()
    expect(mockProjectsFindFirst).not.toHaveBeenCalled()
  })

  it('fetches member detail and returns first row', async () => {
    const rows = [{ id: 'user-1', name: 'User One' }]
    const chain = createSelectChainWithLimitResult(rows)
    mockSelect.mockReturnValue(chain)

    const { getMember } = await import('@/lib/server/fetcher/admin/get-member')
    const result = await getMember('00000000-0000-4000-8000-000000000002')

    expect(result).toEqual({ id: 'user-1', name: 'User One' })
    expect(chain.limit).toHaveBeenCalledWith(1)
  })

  it('queries members whose Better Auth id is not a uuid', async () => {
    const rows = [{ id: 'aB3dE5fG7hJ9kL1mN3pQ5rS7tV9wX1yZ', name: 'New User' }]
    const chain = createSelectChainWithLimitResult(rows)
    mockSelect.mockReturnValue(chain)

    const { getMember } = await import('@/lib/server/fetcher/admin/get-member')

    await expect(
      getMember('aB3dE5fG7hJ9kL1mN3pQ5rS7tV9wX1yZ')
    ).resolves.toEqual(rows[0])
  })

  it('fetches part detail and keeps related users', async () => {
    mockPartsFindFirst.mockResolvedValue({ id: 3, usersToParts: [] })
    const { getPart } = await import('@/lib/server/fetcher/admin/get-part')

    await expect(getPart(3)).resolves.toEqual({ id: 3, usersToParts: [] })
    expect(mockPartsFindFirst).toHaveBeenCalledTimes(1)
  })

  it('fetches session detail and author when session exists', async () => {
    mockSessionsFindFirst.mockResolvedValue({
      id: 'session-1',
      authorId: 'author-1',
      userToSession: [],
      author: { id: 'author-1', name: 'Author' },
    })

    const { getSession } =
      await import('@/lib/server/fetcher/admin/get-session')
    const result = await getSession('00000000-0000-4000-8000-000000000003')

    expect(result).toEqual({
      id: 'session-1',
      authorId: 'author-1',
      userToSession: [],
      author: { id: 'author-1', name: 'Author' },
    })
    expect(mockSessionsFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        with: expect.objectContaining({
          author: true,
        }),
      })
    )
    expect(mockUsersFindFirst).not.toHaveBeenCalled()
  })

  it('returns undefined when session detail does not exist', async () => {
    mockSessionsFindFirst.mockResolvedValue(undefined)
    const { getSession } =
      await import('@/lib/server/fetcher/admin/get-session')

    await expect(
      getSession('00000000-0000-4000-8000-000000000004')
    ).resolves.toBeUndefined()
    expect(mockUsersFindFirst).not.toHaveBeenCalled()
  })

  it('returns undefined for a non-uuid session id without hitting the db', async () => {
    const { getSession } =
      await import('@/lib/server/fetcher/admin/get-session')

    await expect(getSession('missing')).resolves.toBeUndefined()
    expect(mockSessionsFindFirst).not.toHaveBeenCalled()
  })
})
