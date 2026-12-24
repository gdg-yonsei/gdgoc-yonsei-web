import { describe, expect, it } from 'vitest'
import {
  MAX_TRANSFERS,
  MAX_TRANSFERS_PER_USER,
  acquireTransferSlot,
} from '@/lib/server/uploads/transfer-slots'

describe('acquireTransferSlot', () => {
  it('limits how many transfers one user runs at once', () => {
    const held = Array.from({ length: MAX_TRANSFERS_PER_USER }, () =>
      acquireTransferSlot('user-a')
    )
    expect(held.every(Boolean)).toBe(true)
    expect(acquireTransferSlot('user-a')).toBeNull()

    held[0]?.()
    const next = acquireTransferSlot('user-a')
    expect(next).not.toBeNull()

    next?.()
    held.slice(1).forEach((release) => release?.())
  })

  it('limits transfers across all users', () => {
    const held = Array.from({ length: MAX_TRANSFERS }, (_, index) =>
      acquireTransferSlot(`user-${index}`)
    )
    expect(held.every(Boolean)).toBe(true)
    expect(acquireTransferSlot('someone-else')).toBeNull()

    held.forEach((release) => release?.())
    const next = acquireTransferSlot('someone-else')
    expect(next).not.toBeNull()
    next?.()
  })

  it('frees a slot only once even when released twice', () => {
    const first = acquireTransferSlot('user-a')
    const second = acquireTransferSlot('user-a')
    first?.()
    first?.()
    // 두 번 반납해도 아직 하나가 실행 중이므로 한 자리만 빈다.
    const third = acquireTransferSlot('user-a')
    expect(third).not.toBeNull()
    expect(acquireTransferSlot('user-a')).toBeNull()
    second?.()
    third?.()
  })
})
