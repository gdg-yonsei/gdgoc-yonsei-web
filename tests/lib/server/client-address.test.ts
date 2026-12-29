import { describe, expect, it, vi } from 'vitest'
import { getClientAddress } from '@/lib/server/client-address'

describe('getClientAddress', () => {
  it('uses the address Cloudflare saw', () => {
    const headers = new Headers({ 'cf-connecting-ip': '203.0.113.7' })
    expect(getClientAddress(headers)).toBe('203.0.113.7')
  })

  it.each(['x-forwarded-for', 'x-real-ip', 'true-client-ip', 'forwarded'])(
    'ignores %s, which the visitor can write',
    (name) => {
      const spoofed = new Headers({
        [name]: '198.51.100.1',
        'cf-connecting-ip': '203.0.113.7',
      })
      expect(getClientAddress(spoofed)).toBe('203.0.113.7')

      // Better Auth는 개발·테스트에서 주소를 못 찾으면 localhost를 준다. 운영처럼 확인한다.
      vi.stubEnv('NODE_ENV', 'production')
      vi.stubEnv('TEST', '')
      expect(
        getClientAddress(new Headers({ [name]: '198.51.100.1' }))
      ).not.toBe('198.51.100.1')
      vi.unstubAllEnvs()
    }
  )

  it('groups IPv6 visitors by /64', () => {
    const at = (ip: string) =>
      getClientAddress(new Headers({ 'cf-connecting-ip': ip }))
    expect(at('2001:db8:1:2::1')).toBe(at('2001:db8:1:2:aaaa:bbbb:cccc:dddd'))
    expect(at('2001:db8:1:2::1')).not.toBe(at('2001:db8:1:3::1'))
  })
})
