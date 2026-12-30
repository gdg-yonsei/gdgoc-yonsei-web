import { describe, expect, it } from 'vitest'
import {
  isAllowed,
  isEverAllowed,
  isLeadOrAbove,
  PERMISSION_POLICY,
  ruleFor,
} from '@/lib/server/permission/policy'

const inGeneration = { inGeneration: true }

describe('permission policy', () => {
  it('grants member ownership-based permissions for own data', () => {
    const own = { isOwner: true }

    expect(isAllowed('MEMBER', 'put', 'members', own)).toBe(true)
    expect(isAllowed('MEMBER', 'delete', 'members', own)).toBe(true)
    expect(isAllowed('MEMBER', 'put', 'projects', own)).toBe(true)
  })

  it('denies member ownership-based permissions for other users data', () => {
    expect(isAllowed('MEMBER', 'put', 'members')).toBe(false)
    expect(isAllowed('MEMBER', 'delete', 'members')).toBe(false)
    expect(isAllowed('MEMBER', 'put', 'projects')).toBe(false)
  })

  it('lets members create projects only in their own generations', () => {
    expect(isAllowed('MEMBER', 'post', 'projects', inGeneration)).toBe(true)
    expect(
      isAllowed('MEMBER', 'post', 'projects', { inGeneration: false })
    ).toBe(false)
  })

  it('denies generation-scoped rules when the generation is not established', () => {
    // 기수를 확인하지 않은 호출은 거부된다(fail closed).
    expect(isAllowed('MEMBER', 'post', 'projects')).toBe(false)
    expect(isAllowed('CORE', 'post', 'sessions')).toBe(false)
    expect(isAllowed('CORE', 'put', 'parts')).toBe(false)
    expect(isAllowed('CORE', 'delete', 'projects')).toBe(false)
    // 소유자라는 사실은 기수 전용 규칙을 대신하지 못한다.
    expect(isAllowed('CORE', 'delete', 'projects', { isOwner: true })).toBe(
      false
    )
  })

  it('lets core edit own content outside their generations but nothing else', () => {
    expect(isAllowed('CORE', 'put', 'projects', { isOwner: true })).toBe(true)
    expect(isAllowed('CORE', 'put', 'sessions', inGeneration)).toBe(true)
    expect(
      isAllowed('CORE', 'put', 'sessions', {
        isOwner: false,
        inGeneration: false,
      })
    ).toBe(false)
  })

  it('gives the super admin everything a lead can do', () => {
    expect(PERMISSION_POLICY.SUPER_ADMIN).toEqual(PERMISSION_POLICY.LEAD)
  })

  it('treats only leads and super admins as managing every generation', () => {
    const roles = Object.keys(
      PERMISSION_POLICY
    ) as (keyof typeof PERMISSION_POLICY)[]
    expect(roles.filter(isLeadOrAbove).sort()).toEqual(['LEAD', 'SUPER_ADMIN'])
  })

  it('never scopes lead to a generation', () => {
    for (const resource of ['projects', 'sessions', 'parts'] as const) {
      expect(ruleFor('LEAD', 'put', resource)).toBe(true)
      expect(isAllowed('LEAD', 'delete', resource)).toBe(true)
    }
  })

  it('reports whether a role could ever perform an action', () => {
    expect(isEverAllowed('MEMBER', 'post', 'projects')).toBe(true)
    expect(isEverAllowed('MEMBER', 'post', 'sessions')).toBe(false)
    expect(isEverAllowed('UNVERIFIED', 'get', 'adminPage')).toBe(false)
  })

  it('grants lead full permissions', () => {
    expect(isAllowed('LEAD', 'get', 'generationsPage')).toBe(true)
    expect(isAllowed('LEAD', 'post', 'membersRole')).toBe(true)
    expect(isAllowed('LEAD', 'delete', 'parts')).toBe(true)
  })

  it('keeps generation management and role changes away from core', () => {
    expect(isAllowed('CORE', 'get', 'generationsPage')).toBe(false)
    expect(isAllowed('CORE', 'put', 'membersRole')).toBe(false)
    expect(isAllowed('CORE', 'delete', 'parts')).toBe(false)
    expect(isAllowed('CORE', 'delete', 'sessions', inGeneration)).toBe(true)
  })

  it('lets only lead manage announcements', () => {
    expect(isAllowed('LEAD', 'get', 'announcementsPage')).toBe(true)
    expect(isAllowed('LEAD', 'post', 'announcements')).toBe(true)
    expect(isAllowed('LEAD', 'delete', 'announcements')).toBe(true)
    for (const role of ['MEMBER', 'CORE', 'ALUMNUS'] as const) {
      expect(isAllowed(role, 'get', 'announcementsPage')).toBe(false)
      expect(isAllowed(role, 'post', 'announcements')).toBe(false)
      expect(isAllowed(role, 'delete', 'announcements')).toBe(false)
    }
  })

  it('denies unverified all permissions, even on own data', () => {
    const own = { isOwner: true }

    expect(isAllowed('UNVERIFIED', 'get', 'adminPage', own)).toBe(false)
    expect(isAllowed('UNVERIFIED', 'post', 'projects', own)).toBe(false)
    expect(isAllowed('UNVERIFIED', 'put', 'members', own)).toBe(false)
    expect(isAllowed('UNVERIFIED', 'delete', 'parts', own)).toBe(false)
    expect(PERMISSION_POLICY.UNVERIFIED).toEqual({})
  })

  it('lets every verified role reach the shared admin pages', () => {
    for (const role of ['MEMBER', 'CORE', 'LEAD', 'ALUMNUS'] as const) {
      expect(isAllowed(role, 'get', 'adminPage')).toBe(true)
      expect(isAllowed(role, 'get', 'profilePage')).toBe(true)
    }
  })

  it('limits the public cache refresh to core and lead', () => {
    expect(isAllowed('LEAD', 'put', 'publicCache')).toBe(true)
    expect(isAllowed('CORE', 'put', 'publicCache')).toBe(true)
    expect(isAllowed('MEMBER', 'put', 'publicCache', { isOwner: true })).toBe(
      false
    )
    expect(isAllowed('ALUMNUS', 'put', 'publicCache')).toBe(false)
  })
})

describe('analyticsPage', () => {
  it.each(['MEMBER', 'CORE', 'LEAD', 'ALUMNUS'] as const)(
    'lets %s open the analytics pages',
    (role) => {
      expect(isAllowed(role, 'get', 'analyticsPage')).toBe(true)
    }
  )

  it('keeps unverified accounts out and grants no write access', () => {
    expect(isAllowed('UNVERIFIED', 'get', 'analyticsPage')).toBe(false)
    expect(isAllowed('LEAD', 'post', 'analyticsPage')).toBe(false)
  })
})
