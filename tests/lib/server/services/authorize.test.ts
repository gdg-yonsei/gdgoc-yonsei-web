import { describe, expect, it, vi } from 'vitest'

vi.mock('@/db', () => ({ db: {} }))

import {
  authorize,
  authorizeRole,
  canChangeMemberEmail,
  canEditMember,
  canNonLeadAddToPart,
  mayChangeEmailWithoutConfirmation,
  requiredScopeFor,
  roleCouldEver,
} from '@/lib/server/services/admin/authorize'
import type { Actor, Role } from '@/lib/server/services/admin/types'

const mcp = (role: Role, scopes: Actor['scopes'], userId = 'u1'): Actor => ({
  userId,
  role,
  scopes,
  via: 'mcp',
})

const web = (role: Role, userId = 'me'): Actor => ({
  userId,
  role,
  scopes: 'session',
  via: 'web',
})

describe('requiredScopeFor', () => {
  it.each([
    ['get', 'sessionsPage', 'gyms:read'],
    ['post', 'sessions', 'gyms:write'],
    ['put', 'projects', 'gyms:write'],
    ['delete', 'sessions', 'gyms:admin'],
    ['put', 'membersRole', 'gyms:admin'],
  ] as const)('%s %s → %s', (action, resource, scope) => {
    expect(requiredScopeFor(action, resource)).toBe(scope)
  })
})

describe('authorize', () => {
  it('LEAD with read-only token cannot write', () => {
    const result = authorize(mcp('LEAD', ['gyms:read']), 'post', 'sessions')
    expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('MEMBER can update own project but not others', () => {
    const actor = mcp('MEMBER', ['gyms:read', 'gyms:write'])
    expect(authorize(actor, 'put', 'projects', 'u1').ok).toBe(true)
    expect(authorize(actor, 'put', 'projects', 'u2')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
  })

  it('web session actor skips scope checks', () => {
    const web: Actor = {
      userId: 'u1',
      role: 'CORE',
      scopes: 'session',
      via: 'web',
    }
    expect(authorizeRole(web, 'delete', 'sessions').ok).toBe(true)
    // 기수 범위 규칙은 기수를 확인하는 authorizeAccess로만 통과한다.
    expect(authorize(web, 'delete', 'sessions').ok).toBe(false)
  })

  it('UNVERIFIED can do nothing', () => {
    const actor = mcp('UNVERIFIED', ['gyms:read', 'gyms:write', 'gyms:admin'])
    expect(authorize(actor, 'get', 'sessionsPage').ok).toBe(false)
  })
})

describe('roleCouldEver', () => {
  it('ignores ownership for tool listing', () => {
    expect(roleCouldEver('MEMBER', 'put', 'projects')).toBe(true)
    expect(roleCouldEver('MEMBER', 'delete', 'projects')).toBe(false)
    expect(roleCouldEver('CORE', 'put', 'membersRole')).toBe(false)
    expect(roleCouldEver('ALUMNUS', 'post', 'projects')).toBe(false)
  })
})

describe('canEditMember', () => {
  it('leaves a super admin to super admins', () => {
    const target = { id: 'x', role: 'SUPER_ADMIN' } as const
    expect(canEditMember(web('LEAD'), target)).toBe(false)
    expect(canEditMember(web('SUPER_ADMIN'), target)).toBe(true)
  })

  it('lets anyone edit their own record', () => {
    expect(canEditMember(web('MEMBER'), { id: 'me', role: 'MEMBER' })).toBe(
      true
    )
  })

  it('lets LEAD edit anyone', () => {
    expect(canEditMember(web('LEAD'), { id: 'x', role: 'LEAD' })).toBe(true)
  })

  it.each([
    ['MEMBER', true],
    ['ALUMNUS', true],
    ['UNVERIFIED', true],
    ['CORE', false],
    ['LEAD', false],
  ] as const)('CORE editing a %s → %s', (role, allowed) => {
    expect(canEditMember(web('CORE'), { id: 'x', role })).toBe(allowed)
  })

  it('never lets MEMBER edit someone else', () => {
    expect(canEditMember(web('MEMBER'), { id: 'x', role: 'ALUMNUS' })).toBe(
      false
    )
  })
})

describe('canChangeMemberEmail', () => {
  const me = (role: Role) => ({ id: 'me', role })
  const other = (role: Role) => ({ id: 'x', role })

  it('allows the owner, a LEAD for lower members and a super admin for everyone', () => {
    expect(canChangeMemberEmail(web('MEMBER'), me('MEMBER'))).toBe(true)
    expect(canChangeMemberEmail(web('LEAD'), me('LEAD'))).toBe(true)
    expect(canChangeMemberEmail(web('CORE'), other('MEMBER'))).toBe(false)
    expect(canChangeMemberEmail(web('LEAD'), other('CORE'))).toBe(true)
    for (const role of ['LEAD', 'SUPER_ADMIN'] as const) {
      expect(canChangeMemberEmail(web('LEAD'), other(role))).toBe(false)
      expect(canChangeMemberEmail(web('SUPER_ADMIN'), other(role))).toBe(true)
    }
  })

  // 이메일 변경은 계정을 넘겨주는 일이라 스코프와 무관하게 MCP 토큰에는 허용하지 않는다.
  it('never allows an MCP token, whatever its role and scopes', () => {
    const everything = ['gyms:read', 'gyms:write', 'gyms:admin'] as const
    const lead = mcp('LEAD', [...everything], 'me')
    expect(canChangeMemberEmail(lead, other('MEMBER'))).toBe(false)
    expect(canChangeMemberEmail(lead, me('LEAD'))).toBe(false)
    expect(
      canChangeMemberEmail(mcp('MEMBER', [...everything], 'me'), me('MEMBER'))
    ).toBe(false)
  })
})

describe('mayChangeEmailWithoutConfirmation', () => {
  it('trusts only an address a LEAD set on the web', () => {
    expect(
      mayChangeEmailWithoutConfirmation({ role: 'LEAD', via: 'web' })
    ).toBe(true)
    expect(
      mayChangeEmailWithoutConfirmation({ role: 'LEAD', via: 'mcp' })
    ).toBe(false)
    expect(
      mayChangeEmailWithoutConfirmation({ role: 'MEMBER', via: 'web' })
    ).toBe(false)
  })
})

describe('canNonLeadAddToPart', () => {
  const mine = new Set([9])

  it('allows members without a generation and members of a shared generation', () => {
    expect(canNonLeadAddToPart(mine, [])).toBe(true)
    expect(canNonLeadAddToPart(mine, [null])).toBe(true)
    expect(canNonLeadAddToPart(mine, [5, 9])).toBe(true)
  })

  it('refuses members who only belong to other generations', () => {
    expect(canNonLeadAddToPart(mine, [5])).toBe(false)
    expect(canNonLeadAddToPart(new Set(), [5])).toBe(false)
  })
})
