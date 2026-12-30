// 가입 대기 수와 승인 링크는 승인 권한(put membersRole)이 있는 사람에게만 보여야 한다.
import { isValidElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '@/db/schema/users'

const mocks = vi.hoisted(() => ({
  getUserRole: vi.fn(),
}))

vi.mock('@/db', () => ({ db: {} }))
vi.mock('@/auth', () => ({
  getAuthSession: vi.fn(async () => ({
    user: { id: 'me' },
    session: { id: 'login-session' },
  })),
}))
vi.mock('@/lib/server/fetcher/admin/get-user-role', () => ({
  getUserRole: mocks.getUserRole,
}))
vi.mock('@/lib/server/fetcher/admin/get-member', () => ({
  getMember: vi.fn(async () => ({ firstName: 'Min', lastName: 'Kim' })),
}))
vi.mock('@/lib/server/admin-generation-scope', () => ({
  resolveAdminGenerationScope: vi.fn(async () => ({
    scope: { kind: 'generation', generationId: 1 },
    selectedGeneration: { id: 1, name: '1st' },
  })),
}))
vi.mock('@/lib/mcp/config', () => ({
  getMcpResourceUrl: () => 'https://example.test/api/mcp',
}))
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
  cookies: () => Promise.resolve({ get: () => undefined }),
}))

import AdminPage from '@/app/(admin)/admin/page'
import DashboardStats from '@/app/(admin)/admin/dashboard-stats'

// 서버 컴포넌트가 돌려준 요소 트리에서 조건에 맞는 요소를 찾는다(자식 컴포넌트는 실행하지 않는다).
function findElements(
  node: ReactNode,
  matches: (element: {
    type: unknown
    props: Record<string, unknown>
  }) => boolean
): { type: unknown; props: Record<string, unknown> }[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => findElements(child, matches))
  }
  if (!isValidElement<Record<string, unknown>>(node)) return []
  return [
    ...(matches(node) ? [node] : []),
    ...Object.values(node.props).flatMap((value) =>
      findElements(value as ReactNode, matches)
    ),
  ]
}

async function renderDashboardAs(role: Role) {
  mocks.getUserRole.mockResolvedValue(role)
  const tree = await AdminPage()
  return {
    stats: findElements(tree, (element) => element.type === DashboardStats)[0],
    approveLinks: findElements(
      tree,
      (element) =>
        typeof element.props.href === 'string' &&
        element.props.href.includes('/admin/members/accept')
    ),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('dashboard pending approvals', () => {
  it('hides the pending sign-up count and the approve link from CORE', async () => {
    const { stats, approveLinks } = await renderDashboardAs('CORE')

    expect(stats?.props.showPendingApprovals).toBe(false)
    expect(approveLinks).toHaveLength(0)
  })

  it('shows them to LEAD, who can approve members', async () => {
    const { stats, approveLinks } = await renderDashboardAs('LEAD')

    expect(stats?.props.showPendingApprovals).toBe(true)
    expect(approveLinks).toHaveLength(1)
  })
})
