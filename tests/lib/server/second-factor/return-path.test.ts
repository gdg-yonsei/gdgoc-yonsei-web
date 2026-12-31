import { describe, expect, it } from 'vitest'
import {
  secondFactorPath,
  secondFactorReturnPath,
} from '@/lib/server/second-factor/return-path'

describe('secondFactorReturnPath', () => {
  it.each([
    '/admin',
    '/admin/members/1?tab=a',
    '/ko/admin/members',
    '/auth/mcp-consent?client_id=a&sig=b%2Fc',
    '/auth/email-change?token=abc',
    '/auth/image-upload?target=sessions',
    '/api/auth/oauth2/authorize?client_id=a&redirect_uri=https%3A%2F%2Fa.example',
  ])('goes back to %s', (path) => {
    expect(secondFactorReturnPath(path)).toBe(path)
    const query = new URL(secondFactorPath(path), 'https://a.example')
    expect(query.searchParams.get('next')).toBe(path)
  })

  it.each([
    undefined,
    ['/admin'],
    '',
    'https://evil.example/admin',
    '//evil.example/admin',
    '/\\evil.example/admin',
    '\\\\evil.example/admin',
    '/admin/../auth/sign-out',
    '/admin/..//evil.example',
    '/administrator',
    '/api/auth/sign-out',
    '/api/auth/oauth2/authorize',
    'javascript:alert(1)',
    '/\t/evil.example/admin',
  ])('ignores %s', (path) => {
    expect(secondFactorReturnPath(path)).toBe('/admin')
  })
})
