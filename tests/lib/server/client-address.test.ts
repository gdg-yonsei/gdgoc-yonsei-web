import { describe, expect, it } from 'vitest'
import { getClientAddress } from '@/lib/server/client-address'

function address(forwardedFor: string) {
  return getClientAddress(new Headers({ 'x-forwarded-for': forwardedFor }))
}

describe('getClientAddress', () => {
  it('uses the single address a proxy sets', () => {
    expect(address('203.0.113.7')).toBe('203.0.113.7')
  })

  it.each([
    ['Docker network', '172.18.0.3'],
    ['private network', '10.0.0.5'],
    ['home or office network', '192.168.0.2'],
    ['loopback', '127.0.0.1'],
    ['IPv6 private network', 'fd00::5'],
    ['IPv6 loopback', '::1'],
  ])('skips a proxy on the %s', (_name, proxy) => {
    expect(address(`203.0.113.7, ${proxy}`)).toBe('203.0.113.7')
  })

  it('ignores addresses that the visitor put in front', () => {
    expect(address('198.51.100.1, 203.0.113.7, 172.18.0.3')).toBe('203.0.113.7')
    expect(address('10.0.0.1, 203.0.113.7')).toBe('203.0.113.7')
  })
})
