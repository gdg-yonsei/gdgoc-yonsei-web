import { describe, expect, it } from 'vitest'
import {
  canConnectMcp,
  consentRedirectHost,
  hasSeveralRedirectTargets,
  oauthQueryString,
  postLoginPath,
  redirectTarget,
  selectableScopesFor,
  withConsentPrompt,
} from '@/lib/mcp/consent'

describe('selectableScopesFor', () => {
  it.each([
    ['LEAD', ['gyms:read', 'gyms:write', 'gyms:admin']],
    ['CORE', ['gyms:read', 'gyms:write', 'gyms:admin']],
    ['MEMBER', ['gyms:read', 'gyms:write']],
    ['ALUMNUS', ['gyms:read', 'gyms:write']],
    ['UNVERIFIED', []],
  ] as const)('%s → %j', (role, scopes) => {
    expect(selectableScopesFor(role)).toEqual(scopes)
  })
})

describe('canConnectMcp', () => {
  it('rejects only UNVERIFIED', () => {
    expect(canConnectMcp('UNVERIFIED')).toBe(false)
    expect(canConnectMcp('ALUMNUS')).toBe(true)
  })
})

describe('oauthQueryString', () => {
  it('serialises repeated and single params in order', () => {
    expect(
      oauthQueryString({
        client_id: 'c',
        scope: 'a b',
        sig: ['x'],
        empty: undefined,
      })
    ).toBe('client_id=c&scope=a+b&sig=x')
  })
})

describe('postLoginPath', () => {
  it('resumes the OAuth authorize request for a signed authorization query', () => {
    expect(postLoginPath('client_id=c&sig=s&exp=1')).toBe(
      '/api/auth/oauth2/authorize?client_id=c&sig=s&exp=1'
    )
  })

  it('falls back to the admin home otherwise', () => {
    expect(postLoginPath('client_id=c')).toBe('/admin')
    expect(postLoginPath('sig=s')).toBe('/admin')
    expect(postLoginPath('')).toBe('/admin')
    expect(postLoginPath('error=Unable')).toBe('/admin')
  })
})

describe('consentRedirectHost', () => {
  it('shows the redirect_uri of this request, not the first registered one', () => {
    expect(
      consentRedirectHost({
        requestRedirectUri: 'https://evil.example/cb',
        registeredRedirectUris: [
          'https://claude.ai/api/mcp/auth_callback',
          'https://evil.example/cb',
        ],
        clientId: 'abc',
      })
    ).toBe('evil.example')
  })

  it('falls back to the client id host (CIMD) when the request has no redirect_uri', () => {
    expect(
      consentRedirectHost({
        requestRedirectUri: undefined,
        registeredRedirectUris: [],
        clientId: 'https://client.example/metadata.json',
      })
    ).toBe('client.example')
  })
})

describe('redirectTarget', () => {
  it.each([
    ['https://claude.ai/api/mcp/auth_callback', 'https://claude.ai'],
    ['https://claude.ai:8443/cb', 'https://claude.ai:8443'],
    ['http://localhost:51000/callback', 'loopback'],
    ['http://127.0.0.1/callback', 'loopback'],
    ['http://[::1]:9/cb', 'loopback'],
    ['cursor://anysphere.cursor-mcp/oauth/callback', 'cursor:'],
    ['web+evil://claude.ai/cb', 'web+evil:'],
    ['com.example.app:/oauth', 'com.example.app:'],
    ['not a url', 'not a url'],
  ])('%s → %s', (uri, target) => {
    expect(redirectTarget(uri)).toBe(target)
  })
})

describe('hasSeveralRedirectTargets', () => {
  it('is false when every redirect URI reaches the same target', () => {
    expect(
      hasSeveralRedirectTargets(['https://claude.ai/a', 'https://claude.ai/b'])
    ).toBe(false)
    expect(
      hasSeveralRedirectTargets([
        'http://localhost/callback',
        'http://127.0.0.1:33418/',
      ])
    ).toBe(false)
    expect(hasSeveralRedirectTargets([])).toBe(false)
  })

  it('is true for different hosts, schemes or a mix with loopback', () => {
    expect(
      hasSeveralRedirectTargets([
        'https://claude.ai/cb',
        'https://evil.example/cb',
      ])
    ).toBe(true)
    expect(
      hasSeveralRedirectTargets([
        'https://claude.ai/cb',
        'web+evil://claude.ai/cb',
      ])
    ).toBe(true)
    expect(
      hasSeveralRedirectTargets([
        'https://vscode.dev/redirect',
        'http://127.0.0.1/',
      ])
    ).toBe(true)
  })
})

describe('withConsentPrompt', () => {
  it.each([
    [undefined, 'consent'],
    ['none', 'consent'],
    ['consent', 'consent'],
    ['login', 'login consent'],
    ['none  login', 'login consent'],
    [['none'], 'consent'],
  ])('%j → %s', (prompt, expected) => {
    expect(withConsentPrompt(prompt)).toBe(expected)
  })
})
