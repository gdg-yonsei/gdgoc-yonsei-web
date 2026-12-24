import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getMembers } = vi.hoisted(() => ({ getMembers: vi.fn() }))
vi.mock('@/lib/server/fetcher/admin/get-members', () => ({ getMembers }))

import { getSessionMemberOptions } from '@/app/(admin)/admin/sessions/_lib/session-member-options'

const row = (id: string, generationId: number, part: string) => ({
  id,
  name: id,
  firstName: 'First',
  firstNameKo: '이름',
  lastName: 'Last',
  lastNameKo: '성',
  role: 'CORE',
  image: `https://cdn.example/users/${id}.png`,
  part,
  generationId,
  generation: `gen-${generationId}`,
  isForeigner: false,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('getSessionMemberOptions', () => {
  it('reads members of every generation explicitly', async () => {
    getMembers.mockResolvedValue([])
    await getSessionMemberOptions()
    // 범위 없이 부르면 "접근할 기수 없음"으로 보고 빈 목록이 된다.
    expect(getMembers).toHaveBeenCalledWith({ kind: 'all' })
  })

  it('sends the browser only the fields the picker draws', async () => {
    getMembers.mockResolvedValue([
      row('a', 2, 'Web'),
      row('a', 1, 'Cloud'),
      row('b', 2, 'Web'),
    ])

    const options = await getSessionMemberOptions()

    expect(options).toEqual([
      {
        id: 'a',
        name: 'a',
        firstName: 'First',
        firstNameKo: '이름',
        lastName: 'Last',
        lastNameKo: '성',
        isForeigner: false,
        memberships: [
          { generationId: 2, generation: 'gen-2', part: 'Web' },
          { generationId: 1, generation: 'gen-1', part: 'Cloud' },
        ],
      },
      expect.objectContaining({ id: 'b' }),
    ])
    // 역할과 이미지는 선택기가 쓰지 않으므로 보내지 않는다.
    const sent = JSON.stringify(options)
    expect(sent).not.toContain('CORE')
    expect(sent).not.toContain('cdn.example')
  })
})
