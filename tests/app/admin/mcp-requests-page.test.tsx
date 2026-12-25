import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import type { PendingActionRequest } from '@/lib/mcp/action-requests'
import { fail, ok } from '@/lib/server/services/admin/types'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('next/server', () => ({ connection: vi.fn() }))
vi.mock('@/lib/server/permission/require-permission', () => ({
  requirePermission: vi.fn(),
}))
vi.mock('@/lib/server/services/admin/web-actor', () => ({
  getWebActor: vi.fn(async () => ({ userId: 'me', role: 'LEAD' })),
}))
vi.mock('@/lib/mcp/tools', () => ({ ALL_TOOLS: [] }))
vi.mock('@/lib/mcp/action-requests', () => ({
  actionRequestAnchor: (id: string) => `request-${id}`,
  listActionRequests: list,
}))
vi.mock('@/lib/admin-i18n/server', async () => ({
  getAdminLocale: vi.fn(async () => 'en'),
  getAdminMessages: (await import('@/lib/admin-i18n')).getAdminMessages,
  localizeAdminHref: (path: string) => `/en${path}`,
}))
vi.mock('@/app/(admin)/admin/mcp/requests/actions', () => ({
  decideMcpRequestAction: vi.fn(),
}))

import McpRequestsPage from '@/app/(admin)/admin/mcp/requests/page'

const session = (id: string, day: number): PendingActionRequest => ({
  id,
  tool: 'delete_session',
  action: 'deleteSession',
  clientId: 'client',
  clientName: 'Claude',
  createdAt: new Date('2026-12-25T00:00:00Z'),
  expiresAt: new Date('2026-12-25T01:00:00Z'),
  target: ok({
    id: `session-${id}`,
    name: 'Weekly',
    generation: '12th',
    part: 'Cloud',
    startAt: new Date(Date.UTC(2026, 9, day, 19)),
    author: 'Minji Kim',
    createdAt: new Date('2026-09-01T00:00:00Z'),
    counts: { participants: 14 },
  }),
  shown: `fingerprint-${id}`,
  editedByTool: false,
})

const cards = () => screen.getAllByRole('listitem')

describe('MCP requests page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows what tells targets with the same name apart, and links to each', async () => {
    list.mockResolvedValue([session('a', 1), session('b', 8)])
    render(await McpRequestsPage())

    const [first, second] = cards()
    expect(first).toHaveTextContent('2026.10.01')
    expect(second).toHaveTextContent('2026.10.08')
    for (const value of ['12th', 'Cloud', 'Minji Kim', '14']) {
      expect(first).toHaveTextContent(value)
    }
    expect(within(second!).getByRole('link')).toHaveAttribute(
      'href',
      '/en/admin/sessions/session-b'
    )
    expect(first).not.toHaveTextContent(/An AI tool edited this/)
  })

  it('says when an AI tool edited the target, and cleans up the name', async () => {
    const request = session('a', 1)
    if (!request.target.ok) throw new Error('unreachable')
    request.target.data.name = `Web\u202E${'x'.repeat(500)}`
    list.mockResolvedValue([{ ...request, editedByTool: true }])
    render(await McpRequestsPage())

    const text = cards()[0]!.textContent
    expect(text).toMatch(/An AI tool edited this/)
    expect(text).not.toContain('\u202E')
    expect(text).not.toContain('x'.repeat(201))
  })

  it('offers only rejection when the target is gone', async () => {
    list.mockResolvedValue([
      { ...session('a', 1), target: fail('NOT_FOUND', 'gone'), shown: null },
    ])
    render(await McpRequestsPage())
    expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Reject/ })).toBeEnabled()
  })

  // 맨 위 요청을 확정하면 다음 카드가 그 자리로 올라온다. 한 번 더 누른 클릭이 다음 삭제를 확정하면 안 된다.
  it('makes the next request wait again after the one above it is handled', async () => {
    list.mockResolvedValue([session('a', 1), session('b', 8)])
    const { rerender } = render(await McpRequestsPage())
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    const confirm = () => screen.getAllByRole('button', { name: /^Confirm/ })
    expect(confirm()[1]).toHaveAttribute('aria-disabled', 'false')

    list.mockResolvedValue([session('b', 8)])
    rerender(await McpRequestsPage())
    expect(confirm()).toHaveLength(1)
    expect(confirm()[0]).toHaveAttribute('aria-disabled', 'true')
  })
})
