import { beforeEach, describe, expect, it, vi } from 'vitest'

const { confirm, reject, actor, redirect, forbidden } = vi.hoisted(() => ({
  confirm: vi.fn(),
  reject: vi.fn(),
  actor: vi.fn(),
  redirect: vi.fn(() => {
    throw new Error('redirect')
  }),
  forbidden: vi.fn(() => {
    throw new Error('forbidden')
  }),
}))
vi.mock('@/lib/mcp/action-requests', () => ({
  ACTION_REQUESTS_PATH: '/admin/mcp/requests',
  confirmActionRequest: confirm,
  rejectActionRequest: reject,
}))
vi.mock('@/lib/mcp/tools', () => ({ ALL_TOOLS: ['tools'] }))
vi.mock('@/lib/server/services/admin/web-actor', () => ({ getWebActor: actor }))
vi.mock('@/lib/admin-i18n/server', async () => ({
  getAdminLocale: vi.fn(async () => 'en'),
  getAdminMessages: (await import('@/lib/admin-i18n')).getAdminMessages,
  getLocalizedAdminPath: vi.fn(async (path: string) => `/en${path}`),
}))
vi.mock('next/navigation', () => ({ redirect, forbidden }))

import { decideMcpRequestAction } from '@/app/(admin)/admin/mcp/requests/actions'

const me = { userId: 'me', role: 'LEAD', scopes: 'session', via: 'web' }
const form = (decision: string, requestId = 'request-1') => {
  const data = new FormData()
  data.set('requestId', requestId)
  data.set('decision', decision)
  data.set('shown', 'fingerprint')
  return data
}

beforeEach(() => {
  vi.clearAllMocks()
  actor.mockResolvedValue(me)
})

describe('MCP request decision action', () => {
  it('confirms with the signed-in web actor and returns to the list', async () => {
    confirm.mockResolvedValue({ ok: true, data: {} })
    await expect(
      decideMcpRequestAction({ error: '' }, form('confirm'))
    ).rejects.toThrow('redirect')
    expect(confirm).toHaveBeenCalledWith(me, 'request-1', 'fingerprint', [
      'tools',
    ])
    expect(reject).not.toHaveBeenCalled()
    expect(redirect).toHaveBeenCalledWith('/en/admin/mcp/requests')
  })

  it('rejects without running anything', async () => {
    reject.mockResolvedValue({ ok: true, data: { id: 'request-1' } })
    await expect(
      decideMcpRequestAction({ error: '' }, form('reject'))
    ).rejects.toThrow('redirect')
    expect(reject).toHaveBeenCalledWith(me, 'request-1')
    expect(confirm).not.toHaveBeenCalled()
  })

  it.each([
    ['NOT_FOUND', /does not exist, has expired or was already handled/],
    ['FORBIDDEN', /no longer have permission/],
    ['CONFLICT', /not carried out\. Only pending/],
  ])('shows why a %s failure happened', async (code, shown) => {
    confirm.mockResolvedValue({
      ok: false,
      code,
      message: 'Only pending (UNVERIFIED) users can be approved.',
    })
    const state = await decideMcpRequestAction({ error: '' }, form('confirm'))
    expect(state.error).toMatch(shown)
    expect(redirect).not.toHaveBeenCalled()
  })

  it('does nothing for an unknown decision or a signed-out visitor', async () => {
    const state = await decideMcpRequestAction({ error: '' }, form('approve'))
    expect(state.error).not.toBe('')
    actor.mockResolvedValue(null)
    await expect(
      decideMcpRequestAction({ error: '' }, form('confirm'))
    ).rejects.toThrow('forbidden')
    expect(confirm).not.toHaveBeenCalled()
    expect(reject).not.toHaveBeenCalled()
  })
})
