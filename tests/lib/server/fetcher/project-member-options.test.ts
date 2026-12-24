import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getMembers } = vi.hoisted(() => ({ getMembers: vi.fn() }))

vi.mock('@/lib/server/fetcher/admin/get-members', () => ({ getMembers }))

import { getProjectMemberOptions } from '@/lib/server/fetcher/admin/get-project-member-options'

const row = (id: string, part: string, generationId: number) => ({
  id,
  name: `name-${id}`,
  firstName: 'First',
  firstNameKo: '이름',
  lastName: 'Last',
  lastNameKo: '성',
  role: 'LEAD',
  image: 'https://cdn.example/users/a.png',
  part,
  generationId,
  generation: `${generationId}th`,
  isForeigner: false,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('getProjectMemberOptions', () => {
  // 선택기는 클라이언트 컴포넌트라 넘긴 필드가 모두 페이지 응답에 실린다.
  it('returns only the fields the picker shows, never role, image or generation', async () => {
    getMembers.mockResolvedValue([row('a', 'Web', 11)])

    await expect(getProjectMemberOptions()).resolves.toEqual([
      {
        id: 'a',
        name: 'name-a',
        firstName: 'First',
        firstNameKo: '이름',
        lastName: 'Last',
        lastNameKo: '성',
        isForeigner: false,
        part: 'Web',
      },
    ])
  })

  it('asks for every generation on purpose and lists each member once', async () => {
    getMembers.mockResolvedValue([
      row('a', 'Web', 11),
      row('b', 'AI', 11),
      row('a', 'Mobile', 10),
    ])

    const options = await getProjectMemberOptions()

    expect(getMembers).toHaveBeenCalledWith({ kind: 'all' })
    expect(options.map(({ id }) => id)).toEqual(['a', 'b'])
  })
})
