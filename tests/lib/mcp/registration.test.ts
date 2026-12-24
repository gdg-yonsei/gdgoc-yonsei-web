import { describe, expect, it } from 'vitest'
import {
  registrationRejection,
  withLoopbackApplicationType,
} from '@/lib/mcp/registration'

describe('withLoopbackApplicationType (SEP-837 default)', () => {
  it('marks loopback-only registrations as native', () => {
    expect(
      withLoopbackApplicationType({
        redirect_uris: [
          'http://localhost:9999/callback',
          'http://127.0.0.1:1/cb',
        ],
      })
    ).toMatchObject({ application_type: 'native' })
  })

  it('keeps an explicit application_type', () => {
    expect(
      withLoopbackApplicationType({
        redirect_uris: ['http://localhost:9999/callback'],
        application_type: 'web',
      })
    ).toMatchObject({ application_type: 'web' })
  })

  it('leaves https web clients alone', () => {
    const body = { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }
    expect(withLoopbackApplicationType(body)).toBe(body)
  })

  it('does not treat mixed redirect sets as native', () => {
    const body = {
      redirect_uris: ['http://localhost:1/cb', 'https://example.com/cb'],
    }
    expect(withLoopbackApplicationType(body)).toBe(body)
  })

  it('ignores malformed bodies', () => {
    expect(withLoopbackApplicationType(null)).toBeNull()
    expect(withLoopbackApplicationType({ redirect_uris: 'x' })).toEqual({
      redirect_uris: 'x',
    })
  })
})

// 실제 MCP 클라이언트가 보내는 등록 본문의 모양(redirect 구성 위주).
const REAL_CLIENTS: Record<string, Record<string, unknown>> = {
  'Claude (web connector)': {
    client_name: 'Claude',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
  'Claude Code (loopback)': {
    client_name: 'Claude Code (gyms)',
    redirect_uris: ['http://localhost:54212/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
  'Cursor (custom scheme)': {
    client_name: 'Cursor',
    redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'native',
  },
  'VS Code (two hosts of one site plus loopback)': {
    client_name: 'Visual Studio Code',
    client_uri: 'https://code.visualstudio.com',
    redirect_uris: [
      'https://insiders.vscode.dev/redirect',
      'https://vscode.dev/redirect',
      'http://localhost/',
      'http://127.0.0.1/',
      'http://localhost:33418/',
      'http://127.0.0.1:33418/',
    ],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    application_type: 'native',
  },
  'MCP Inspector (loopback)': {
    client_name: 'MCP Inspector',
    client_uri: 'https://github.com/modelcontextprotocol/inspector',
    redirect_uris: [
      'http://localhost:6274/oauth/callback',
      'http://localhost:6274/oauth/callback/debug',
    ],
    token_endpoint_auth_method: 'none',
  },
}

describe('registrationRejection', () => {
  it.each(Object.entries(REAL_CLIENTS))('accepts %s', (_name, body) => {
    expect(registrationRejection(body)).toBeNull()
  })

  it('rejects https redirect URIs on unrelated hosts', () => {
    expect(
      registrationRejection({
        client_name: 'Claude',
        redirect_uris: [
          'https://claude.ai/api/mcp/auth_callback',
          'https://evil.example/cb',
        ],
      })
    ).toMatchObject({ error: 'invalid_redirect_uri' })
    // 접미사만 같은 다른 호스트는 같은 사이트가 아니다.
    expect(
      registrationRejection({
        redirect_uris: ['https://claude.ai/cb', 'https://evilclaude.ai/cb'],
      })
    ).toMatchObject({ error: 'invalid_redirect_uri' })
  })

  it('accepts sibling hosts under one registered parent host', () => {
    expect(
      registrationRejection({
        redirect_uris: [
          'https://a.client.example/cb',
          'https://client.example/cb',
          'https://b.client.example/cb',
        ],
      })
    ).toBeNull()
  })

  it('rejects back-channel logout fields', () => {
    expect(
      registrationRejection({
        redirect_uris: ['https://client.example/cb'],
        backchannel_logout_uri: 'https://internal.example:8443/',
      })
    ).toMatchObject({ error: 'invalid_client_metadata' })
    expect(
      registrationRejection({
        redirect_uris: ['https://client.example/cb'],
        backchannel_logout_session_required: true,
      })
    ).toMatchObject({ error: 'invalid_client_metadata' })
  })

  it('rejects oversized fields and long lists', () => {
    const base = { redirect_uris: ['https://client.example/cb'] }
    for (const body of [
      { ...base, client_name: 'n'.repeat(201) },
      { ...base, software_id: 's'.repeat(201) },
      { ...base, client_uri: `https://client.example/${'p'.repeat(2048)}` },
      { ...base, scope: 's'.repeat(2049) },
      {
        redirect_uris: Array.from(
          { length: 11 },
          (_, index) => `https://client.example/cb/${index}`
        ),
      },
      { redirect_uris: [`https://client.example/${'p'.repeat(2048)}`] },
      { ...base, contacts: Array.from({ length: 11 }, () => 'a@b.example') },
      { ...base, software_statement: 'j'.repeat(20_000) },
      { ...base, unknown_extension: 'x'.repeat(20_000) },
    ]) {
      expect(registrationRejection(body)).toMatchObject({
        error: 'invalid_client_metadata',
      })
    }
  })

  it('leaves malformed bodies to the library validation', () => {
    expect(registrationRejection(null)).toBeNull()
    expect(registrationRejection({ redirect_uris: 'x' })).toBeNull()
    expect(registrationRejection({ redirect_uris: ['not a url'] })).toBeNull()
  })
})
