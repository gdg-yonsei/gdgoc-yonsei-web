import { describe, expect, it, vi } from 'vitest'

vi.mock('@/db', () => ({ db: {} }))

import { selectablePartMemberOptions } from '@/lib/server/fetcher/admin/get-part-member-options'

const option = (id: string, generations: number[]) => ({
  id,
  name: id,
  firstName: null,
  lastName: null,
  firstNameKo: null,
  lastNameKo: null,
  isForeigner: false,
  usersToParts: generations.map((generationsId) => ({
    part: {
      id: generationsId * 10,
      name: 'Web',
      generationsId,
      generation: { id: generationsId, name: `${generationsId}th` },
    },
  })),
})

const members = [
  option('same', [9]),
  option('unassigned', []),
  option('outsider', [5]),
  option('already-in-part', [5]),
]

describe('selectablePartMemberOptions', () => {
  // 선택기 후보는 페이지 응답에 실린다. CORE에게는 서비스가 받아 주는 사람만 보낸다.
  it('gives a non-LEAD only the members the service would accept, plus current members', () => {
    const selectable = selectablePartMemberOptions(members, {
      canAccessAll: false,
      accessibleGenerationIds: [9],
      keepIds: ['already-in-part'],
    })

    expect(selectable.map(({ id }) => id)).toEqual([
      'same',
      'unassigned',
      'already-in-part',
    ])
  })

  it('gives a LEAD every approved member', () => {
    expect(
      selectablePartMemberOptions(members, {
        canAccessAll: true,
        accessibleGenerationIds: [9],
      })
    ).toHaveLength(members.length)
  })
})
