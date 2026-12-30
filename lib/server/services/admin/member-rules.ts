// 누가 누구의 역할을 바꾸고 계정을 지울 수 있는지 정한다. 웹 폼, MCP 도구, 확정 화면이 같은 규칙을 쓴다.
// - LEAD는 다른 사람을 LEAD로 만들 수 있고 자신을 LEAD 밑으로 내릴 수 있지만, 다른 LEAD는 건드리지 못한다.
// - 최고관리자는 모두를 다루지만 자기 권한은 스스로 내리지 못한다.
// - LEAD와 최고관리자는 각각 한 명 이상 남아야 한다. 최고관리자는 LEAD 수에 넣지 않는다.
import 'server-only'

import { and, eq, ne, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import { guard, type Statement } from '@/db/batch'
import { effectiveRole, users } from '@/db/schema/users'
import { isLeadOrAbove } from '@/lib/server/permission/policy'
import { hasSecondFactor, holdsSecondFactor } from '@/lib/server/second-factor'
import { authorize } from '@/lib/server/services/admin/authorize'
import {
  fail,
  type Actor,
  type Role,
  type ServiceFailure,
} from '@/lib/server/services/admin/types'

export type MemberTarget = { id: string; role: Role }

const SUPER_ADMIN_ONLY = 'Only a super admin can manage a super admin.'
const LEAD_BY_SUPER_ADMIN_ONLY =
  'Only a super admin can change the role of another LEAD or delete them.'
export const MEMBER_CHANGED =
  'This member changed after the page was opened. Reload the page and try again.'

// 역할 변경과 삭제가 함께 보는 조건. 본인인 경우는 부르는 쪽이 먼저 정한다.
function refuseManaging(
  actor: Actor,
  target: MemberTarget
): ServiceFailure | null {
  if (actor.role === 'SUPER_ADMIN' || !isLeadOrAbove(target.role)) return null
  return fail(
    'FORBIDDEN',
    target.role === 'SUPER_ADMIN' ? SUPER_ADMIN_ONLY : LEAD_BY_SUPER_ADMIN_ONLY
  )
}

/** 역할을 바꿀 수 없는 이유. 바꿀 수 있으면 `null`이다. */
export function refuseRoleChange(
  actor: Actor,
  target: MemberTarget,
  next: Role
): ServiceFailure | null {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  if (
    next === 'SUPER_ADMIN' &&
    (actor.role !== 'SUPER_ADMIN' || actor.via !== 'web')
  ) {
    return fail('FORBIDDEN', SUPER_ADMIN_ONLY)
  }
  if (target.id === actor.userId && target.role === actor.role) {
    return actor.role === 'SUPER_ADMIN'
      ? fail(
          'CONFLICT',
          'You cannot change your own role. Ask another super admin.'
        )
      : null
  }
  return refuseManaging(actor, target)
}

/** 최고관리자는 2차 인증 없이는 로그인할 수 없으므로, 수단을 하나 이상 등록한 사람만 임명한다. */
export async function refuseAppointment(
  target: MemberTarget,
  next: Role
): Promise<ServiceFailure | null> {
  return next !== 'SUPER_ADMIN' || (await hasSecondFactor(target.id))
    ? null
    : fail(
        'CONFLICT',
        'This member needs an authenticator app or a passkey that checks a fingerprint, face or PIN before becoming a super admin. An older passkey counts after signing in with it once.'
      )
}

/** 계정을 지울 수 없는 이유. 지울 수 있으면 `null`이다. */
export function refuseMemberDelete(
  actor: Actor,
  target: MemberTarget
): ServiceFailure | null {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  if (target.id === actor.userId) {
    return fail('CONFLICT', 'You cannot delete your own account here.')
  }
  return refuseManaging(actor, target)
}

const holds = (role: Role) => sql`${effectiveRole} = ${role}`

/** 대상 말고도 같은 역할인 사람이 있는지. 한 명 이상 남아야 하는 역할에서 빠질 때만 조건이 있다. */
function anotherRemains(target: MemberTarget, next: Role | null): SQL | null {
  if (!isLeadOrAbove(target.role) || next === target.role) return null
  return sql`exists (select 1 from ${users} where ${and(
    holds(target.role),
    ne(users.id, target.id)
  )})`
}

/** 마지막 LEAD나 최고관리자가 빠지려 하면 그 이유를 돌려준다. `next`가 `null`이면 삭제다. */
export async function refuseLastOne(
  target: MemberTarget,
  next: Role | null
): Promise<ServiceFailure | null> {
  const condition = anotherRemains(target, next)
  if (!condition) return null
  const [remains] = await db
    .select({ held: sql<number>`${condition}` })
    .from(sql`(select 1)`)
  if (remains?.held) return null
  return fail(
    'CONFLICT',
    target.role === 'SUPER_ADMIN'
      ? 'At least one super admin must remain.'
      : 'At least one LEAD must remain. Appoint another LEAD first.'
  )
}

/**
 * 대상을 고치거나 지우는 batch의 맨 앞에 넣는 문장들. 확인한 뒤에 대상의 역할이 바뀌었거나, 동시에 온 요청 때문에 그
 * 역할이 0명이 되거나, 임명할 사람의 2차 인증 수단이 없어지면 batch 전체를 되돌린다(`isGuardFailure`).
 */
export function roleGuards(
  target: MemberTarget,
  next: Role | null
): Statement[] {
  const unchanged = sql`exists (select 1 from ${users} where ${and(
    eq(users.id, target.id),
    holds(target.role)
  )})`
  const appointing = next === 'SUPER_ADMIN' && next !== target.role
  return [
    guard(
      and(
        unchanged,
        anotherRemains(target, next) ?? undefined,
        appointing ? holdsSecondFactor(target.id) : undefined
      )!
    ),
  ]
}
