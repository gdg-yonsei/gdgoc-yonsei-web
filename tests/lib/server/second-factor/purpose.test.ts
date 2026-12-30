import { describe, expect, it } from 'vitest'
import { purposes, SIGN_IN } from '@/lib/server/second-factor/purpose'

describe('purposes', () => {
  it('동작, 대상, 값이 하나라도 다르면 다른 목적이다', () => {
    const all = [
      SIGN_IN,
      purposes.deleteMember('a'),
      purposes.deleteMember('b'),
      purposes.changeRole('a', 'LEAD'),
      purposes.changeRole('a', 'SUPER_ADMIN'),
      purposes.changeRole('b', 'LEAD'),
      purposes.updateMember('a', { role: 'LEAD' }),
      purposes.updateMember('a', { role: 'CORE' }),
      purposes.updateMember('a', { email: 'x@example.com' }),
      purposes.updateMember('a', { role: 'LEAD', email: 'x@example.com' }),
      purposes.deleteGeneration(1),
      purposes.deleteGeneration(2),
      purposes.addPasskey(),
      purposes.deletePasskey('a'),
      purposes.setTotp(),
      purposes.removeTotp(),
      purposes.confirmMcpRequest('a'),
    ]
    expect(new Set(all).size).toBe(all.length)
  })

  it('같은 변경은 적는 순서나 빈 값과 무관하게 같은 목적이다', () => {
    expect(
      purposes.updateMember('a', { email: 'x@example.com', role: 'LEAD' })
    ).toBe(purposes.updateMember('a', { role: 'LEAD', email: 'x@example.com' }))
    expect(purposes.updateMember('a', { role: 'LEAD', email: undefined })).toBe(
      purposes.updateMember('a', { role: 'LEAD' })
    )
  })

  it('구분자를 섞은 값으로 다른 목적을 만들 수 없다', () => {
    expect(purposes.updateMember('a","LEAD', {})).not.toBe(
      purposes.updateMember('a', { role: 'LEAD' })
    )
    expect(purposes.deleteMember(SIGN_IN)).not.toBe(SIGN_IN)
  })
})
