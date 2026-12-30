// 역할 정책에 MCP 스코프와 수정 대상 역할 제한을 추가로 확인한다.
// 기수 범위까지 한 번에 판정하는 진입점은 authorize-access.ts의 authorizeAccess다.
import 'server-only'

import { desc, eq, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { usersToParts } from '@/db/schema/users-to-parts'
import {
  isAllowed,
  isEverAllowed,
  type AccessContext,
  type ActionType,
  type ResourceType,
  isLeadOrAbove,
} from '@/lib/server/permission/policy'
import {
  fail,
  ok,
  type Actor,
  type Role,
  type Scope,
  type ServiceResult,
} from '@/lib/server/services/admin/types'

export function requiredScopeFor(
  action: ActionType,
  resource: ResourceType
): Scope {
  if (resource === 'membersRole' || action === 'delete') return 'gyms:admin'
  if (action === 'get') return 'gyms:read'
  return 'gyms:write'
}

/**
 * 역할 정책 표상 작업이 허용되는지. `ownerId`가 요청자와 같으면 본인 데이터 규칙이 적용된다.
 * 기수 범위 규칙은 `inGeneration`을 넘겨야 충족되며, 넘기지 않으면 거부된다.
 */
export function roleAllows(
  actor: Pick<Actor, 'userId' | 'role'>,
  action: ActionType,
  resource: ResourceType,
  ownerId?: string | null,
  inGeneration?: AccessContext['inGeneration']
): boolean {
  return isAllowed(actor.role, action, resource, {
    isOwner: Boolean(ownerId) && actor.userId === ownerId,
    inGeneration,
  })
}

/** 소유권·기수 조건을 무시하고(모두 충족된다고 가정하고) 역할상 가능한지. 도구 목록 필터용. */
export function roleCouldEver(
  role: Role,
  action: ActionType,
  resource: ResourceType
): boolean {
  return isEverAllowed(role, action, resource)
}

/** Actor가 해당 스코프를 가졌는지. 웹 세션은 스코프 제한이 없다. */
export function hasScope(actor: Actor, scope: Scope): boolean {
  return actor.scopes === 'session' || actor.scopes.includes(scope)
}

export const SCOPE_DENIED = 'The access token does not grant this operation.'
export const ROLE_DENIED = 'You do not have permission for this operation.'

// 역할과 스코프 중 하나라도 부족하면 FORBIDDEN이다. ownerId는 데이터 소유자 ID다.
// 기수 범위 규칙이 걸린 리소스는 이 함수로 통과할 수 없다. authorizeAccess를 써야 한다.
export function authorize(
  actor: Actor,
  action: ActionType,
  resource: ResourceType,
  ownerId?: string | null
): ServiceResult<void> {
  if (!hasScope(actor, requiredScopeFor(action, resource))) {
    return fail('FORBIDDEN', SCOPE_DENIED)
  }
  if (!roleAllows(actor, action, resource, ownerId)) {
    return fail('FORBIDDEN', ROLE_DENIED)
  }
  return ok(undefined)
}

/**
 * 대상을 읽기 전의 1차 관문: 스코프와 "역할상 가능한 작업인지"만 본다.
 * 통과해도 접근이 허용된 것은 아니다. 대상을 읽은 뒤 authorizeAccess로 최종 판정해야 한다.
 * 권한 없는 요청이 ID의 존재 여부를 알아내지 못하도록 DB 조회보다 먼저 부른다.
 */
export function authorizeRole(
  actor: Actor,
  action: ActionType,
  resource: ResourceType
): ServiceResult<void> {
  if (!hasScope(actor, requiredScopeFor(action, resource))) {
    return fail('FORBIDDEN', SCOPE_DENIED)
  }
  if (!isEverAllowed(actor.role, action, resource)) {
    return fail('FORBIDDEN', ROLE_DENIED)
  }
  return ok(undefined)
}

/** LEAD 는 전 기수, 그 외는 자신이 속한 파트의 기수만 접근할 수 있다. */
export async function loadAccessibleGenerations(
  actor: Pick<Actor, 'userId' | 'role'>
): Promise<{ id: number; name: string }[]> {
  if (isLeadOrAbove(actor.role)) {
    return db
      .select({ id: generations.id, name: generations.name })
      .from(generations)
      .orderBy(desc(generations.id))
  }

  return db
    .selectDistinct({ id: generations.id, name: generations.name })
    .from(usersToParts)
    .innerJoin(parts, eq(usersToParts.partId, parts.id))
    .innerJoin(generations, eq(parts.generationsId, generations.id))
    .where(eq(usersToParts.userId, actor.userId))
    .orderBy(desc(generations.id))
}

/** 해당 기수의 데이터를 다룰 수 있는지. LEAD는 모든 기수, 그 외는 자신이 속한 기수만. */
export async function canAccessGeneration(
  actor: Pick<Actor, 'userId' | 'role'>,
  generationId: number | null | undefined
): Promise<boolean> {
  if (isLeadOrAbove(actor.role)) return true
  if (!generationId) return false
  const accessible = await loadAccessibleGenerations(actor)
  return accessible.some((generation) => generation.id === generationId)
}

/** 사용자가 그 기수의 파트에 속하는지 묻는 조건. 쓰는 순간에 권한을 다시 확인하는 `guard`에 넣는다. */
export function belongsToGeneration(userId: string, generationId: number): SQL {
  return sql`exists (
    select 1 from ${usersToParts} join ${parts} on ${parts.id} = ${usersToParts.partId}
    where ${usersToParts.userId} = ${userId} and ${parts.generationsId} = ${generationId}
  )`
}

/** CORE 가 고칠 수 있는 대상 역할. 자기와 같거나 높은 역할은 LEAD 이상만 고친다. */
const CORE_EDITABLE_ROLES: ReadonlySet<Role> = new Set([
  'MEMBER',
  'ALUMNUS',
  'UNVERIFIED',
])

// 멤버 수정은 본인·LEAD 또는 낮은 역할 멤버를 대상으로 하는 CORE에게만 허용한다. 최고관리자는 최고관리자만 고친다.
export function canEditMember(
  actor: Pick<Actor, 'userId' | 'role'>,
  target: { id: string; role: Role }
): boolean {
  if (target.id === actor.userId) return true
  if (target.role === 'SUPER_ADMIN') return actor.role === 'SUPER_ADMIN'
  if (isLeadOrAbove(actor.role)) return true
  return actor.role === 'CORE' && CORE_EDITABLE_ROLES.has(target.role)
}

// 이메일로 소셜 계정을 연결하므로 계정 탈취를 막기 위해 남의 이메일 변경은 LEAD만 허용한다. 주소를 바꾸면 그 계정으로
// 로그인할 수 있으므로 LEAD와 최고관리자의 주소는 최고관리자만 바꾼다.
// 이메일 변경은 계정을 넘겨주는 일이라 MCP 토큰으로는 본인 것도 바꿀 수 없다(스코프로 위임하지 않는다).
export function canChangeMemberEmail(
  actor: Pick<Actor, 'userId' | 'role' | 'via'>,
  target: { id: string; role: Role }
): boolean {
  if (actor.via !== 'web') return false
  if (target.id === actor.userId) return true
  return isLeadOrAbove(target.role)
    ? actor.role === 'SUPER_ADMIN'
    : isLeadOrAbove(actor.role)
}

/**
 * 새 주소를 확인 메일 없이 바로 써도 되는 사람인지. LEAD가 웹에서 바꿀 때만 그렇다(계정 복구 절차).
 * Better Auth는 확인된 이메일이 같은 소셜 계정을 기존 사용자에 자동으로 연결하고, `users.email`은
 * 유일해야 한다. 본인이 적어 넣은 주소를 바로 쓰면 남의 주소를 차지하거나, 저장 실패 여부로 그 주소가
 * 가입돼 있는지 알아낼 수 있다. 그래서 그 밖의 변경은 새 주소로 보낸 링크를 확인한 뒤에만 반영한다.
 */
export function mayChangeEmailWithoutConfirmation(
  actor: Pick<Actor, 'role' | 'via'>
): boolean {
  return actor.via === 'web' && isLeadOrAbove(actor.role)
}

/** 판정된 이메일 변경. `confirm`이면 `users.email`을 쓰지 않고 확인 메일을 보낸다(`email-change.ts`). */
export type EmailChange =
  | { kind: 'write'; values: { email: string; emailVerified: true } }
  | { kind: 'confirm'; email: string }

export const EMAIL_NOT_VIA_MCP =
  'The login email cannot be changed through MCP. Change it on the admin website.'
export const EMAIL_CHANGED_SINCE_RENDER =
  'The email of this account changed after the form was opened. Reload the page and try again.'

/**
 * 이메일 변경 요청을 판정한다. 바꾸지 않으면 `null`, 바꿔도 되면 바로 쓸 값이나 확인받을 주소를 돌려준다.
 * - `submitted`가 없으면(패치에 이메일이 없으면) 이메일과 확인 상태를 건드리지 않는다.
 * - `rendered`는 폼이 그려질 때의 주소다. 저장된 주소와 다르면 그 사이에 주소가 바뀐 것이므로
 *   제출된 값은 요청자가 고른 주소가 아닐 수 있다. 이때는 CONFLICT로 거부한다. 그래서 주소는
 *   요청자가 폼에서 실제로 고쳤을 때만 바뀐다.
 */
export function resolveEmailChange(
  actor: Pick<Actor, 'userId' | 'role' | 'via'>,
  target: { id: string; role: Role },
  {
    stored,
    submitted,
    rendered,
  }: {
    stored: string
    submitted: string | undefined
    rendered: string | null | undefined
  }
): ServiceResult<EmailChange | null> {
  // 검증 스키마가 이메일을 소문자로 맞추므로 대소문자만 다른 값은 변경으로 보지 않는다.
  const current = stored.toLowerCase()
  if (submitted === undefined || submitted === current) return ok(null)

  if (actor.via !== 'web') return fail('FORBIDDEN', EMAIL_NOT_VIA_MCP)
  if (rendered?.trim().toLowerCase() !== current) {
    return fail('CONFLICT', EMAIL_CHANGED_SINCE_RENDER)
  }
  if (!canChangeMemberEmail(actor, target)) {
    return fail(
      'FORBIDDEN',
      isLeadOrAbove(target.role)
        ? 'Only a super admin can change the email of a LEAD.'
        : "Only a LEAD can change another member's email."
    )
  }
  return ok(
    mayChangeEmailWithoutConfirmation(actor)
      ? { kind: 'write', values: { email: submitted, emailVerified: true } }
      : { kind: 'confirm', email: submitted }
  )
}

/**
 * LEAD가 아닌 사람이 파트에 새로 넣을 수 있는 멤버인지. 아직 어느 기수에도 속하지 않았거나,
 * 요청자가 접근할 수 있는 기수에 이미 속해 있어야 한다. 파트 소속이 `sharesGenerationWith`의
 * 근거이므로, 남을 자기 파트에 넣어 그 사람의 연락처와 수정 권한을 얻지 못하게 한다.
 */
export function canNonLeadAddToPart(
  accessibleGenerationIds: ReadonlySet<number>,
  memberGenerationIds: readonly (number | null)[]
): boolean {
  const joined = memberGenerationIds.filter((id) => id !== null)
  return (
    joined.length === 0 || joined.some((id) => accessibleGenerationIds.has(id))
  )
}

// 공유 기수는 연락처 공개·CORE 수정 범위를 정한다. 본인·LEAD는 항상 허용한다.
export async function sharesGenerationWith(
  actor: Pick<Actor, 'userId' | 'role'>,
  memberId: string
): Promise<boolean> {
  if (memberId === actor.userId || isLeadOrAbove(actor.role)) return true
  const [mine, theirs] = await Promise.all([
    loadAccessibleGenerations(actor),
    // 역할과 무관하게 소속 파트의 기수만 본다.
    loadAccessibleGenerations({ userId: memberId, role: 'MEMBER' }),
  ])
  const mineIds = new Set(mine.map((generation) => generation.id))
  return theirs.some((generation) => mineIds.has(generation.id))
}
