import { describe, expect, it, vi } from 'vitest'

vi.mock('@/db', () => ({ db: {} }))

import { isToolVisible } from '@/lib/mcp/registry'
import { ALL_TOOLS } from '@/lib/mcp/tools'
import type { Actor, Role, Scope } from '@/lib/server/services/admin/types'

const actor = (role: Role, scopes: Scope[]): Actor => ({
  userId: 'u',
  role,
  scopes,
  via: 'mcp',
})
const visible = (role: Role, scopes: Scope[]) =>
  ALL_TOOLS.filter((tool) => isToolVisible(actor(role, scopes), tool))
    .map((tool) => tool.name)
    .sort()

describe('MCP tool visibility', () => {
  it('read-only tokens expose only read tools', () => {
    for (const role of ['LEAD', 'CORE', 'MEMBER', 'ALUMNUS'] as const) {
      const names = visible(role, ['gyms:read'])
      expect(names.length, role).toBeGreaterThan(0)
      for (const name of names) {
        expect(ALL_TOOLS.find((tool) => tool.name === name)!.scope).toBe(
          'gyms:read'
        )
      }
    }
  })

  it('UNVERIFIED sees nothing', () => {
    expect(
      visible('UNVERIFIED', ['gyms:read', 'gyms:write', 'gyms:admin'])
    ).toEqual([])
  })

  it('every tool name is unique and snake_case', () => {
    const names = ALL_TOOLS.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names.every((name) => /^[a-z]+(_[a-z]+)*$/.test(name))).toBe(true)
  })

  it('MEMBER never sees delete or role tools', () => {
    const names = visible('MEMBER', ['gyms:read', 'gyms:write', 'gyms:admin'])
    expect(names).not.toContain('delete_session')
    expect(names).not.toContain('update_member_role')
    expect(names).not.toContain('list_members')
    expect(names).toContain('create_project')
    expect(names).toContain('register_session')
    expect(names).toContain('update_my_profile')
  })

  it('CORE cannot manage generations or roles but can delete sessions', () => {
    const names = visible('CORE', ['gyms:read', 'gyms:write', 'gyms:admin'])
    expect(names).not.toContain('create_generation')
    expect(names).not.toContain('update_member_role')
    expect(names).not.toContain('delete_part')
    expect(names).toContain('delete_session')
    expect(names).toContain('create_part')
  })

  it('ALUMNUS can read and edit only their profile', () => {
    const names = visible('ALUMNUS', ['gyms:read', 'gyms:write', 'gyms:admin'])
    expect(names).toContain('list_sessions')
    expect(names).toContain('update_my_profile')
    expect(names).not.toContain('create_project')
    expect(names).not.toContain('create_session')
  })

  // 관리 스코프의 파괴적 도구를 새로 넣으면서 `confirmation`을 빠뜨리면 MCP 호출이 바로 실행된다.
  it('every destructive admin tool needs confirmation on the website', () => {
    const destructive = ALL_TOOLS.filter(
      (tool) =>
        tool.scope === 'gyms:admin' &&
        tool.annotations?.destructiveHint !== false
    )
    expect(destructive.map((tool) => tool.name).sort()).toEqual([
      'approve_member',
      'delete_generation',
      'delete_member',
      'delete_part',
      'delete_project',
      'delete_session',
      'update_member_role',
    ])
    for (const tool of destructive) {
      expect(tool.confirmation?.check, tool.name).toBeTypeOf('function')
    }
    // 읽기·쓰기 도구는 지금처럼 바로 실행된다.
    for (const tool of ALL_TOOLS.filter(
      (tool) => tool.scope !== 'gyms:admin'
    )) {
      expect(tool.confirmation, tool.name).toBeUndefined()
    }
  })

  // 기본값은 관리 도구만 true다. 빠뜨리면 이 표시를 보는 클라이언트가 묻지 않고 덮어쓰거나 지울 수 있다.
  it('marks every write tool that overwrites or removes something as destructive', () => {
    const marked = ALL_TOOLS.filter(
      (tool) => tool.scope === 'gyms:write' && tool.annotations?.destructiveHint
    ).map((tool) => tool.name)
    const expected = ALL_TOOLS.filter(
      (tool) =>
        tool.scope === 'gyms:write' &&
        /^(update|remove|unregister)_/.test(tool.name)
    ).map((tool) => tool.name)
    expect(expected).toContain('update_part')
    expect(marked.sort()).toEqual(expected.sort())
  })
})
