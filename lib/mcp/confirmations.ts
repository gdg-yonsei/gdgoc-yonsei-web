// 웹에서 확정해야 실행되는 도구(`ToolDefinition.confirmation`)의 사전 확인이다.
// 서비스가 실행할 때 하는 권한·대상 확인을 같은 순서로 미리 하고, 확정 화면에 보일 대상의 현재 값을 읽는다.
// 여기서 통과해도 실행을 허락한 것은 아니다. 확정할 때 서비스가 그때의 역할로 다시 판정한다.
import 'server-only'

import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { generations } from '@/db/schema/generations'
import { parts } from '@/db/schema/parts'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { userToSession } from '@/db/schema/user-to-session'
import { effectiveRole, users } from '@/db/schema/users'
import { usersToParts } from '@/db/schema/users-to-parts'
import { usersToProjects } from '@/db/schema/users-to-projects'
import type { ConfirmationTarget } from '@/lib/mcp/registry'
import { authorize, authorizeRole } from '@/lib/server/services/admin/authorize'
import {
  refuseLastOne,
  refuseMemberDelete,
  refuseRoleChange,
} from '@/lib/server/services/admin/member-rules'
import { authorizeAccess } from '@/lib/server/services/admin/authorize-access'
import {
  fail,
  ok,
  type Actor,
  type Role,
  type ServiceResult,
} from '@/lib/server/services/admin/types'

const NOT_FOUND = 'Data not found'

/** `approveMember` 서비스가 쓰는 표와 같다. */
const APPROVAL_ROLES = {
  member: 'MEMBER',
  core: 'CORE',
  alumni: 'ALUMNUS',
} as const satisfies Record<string, Role>

async function memberTarget(actor: Actor, userId: string) {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  const [member] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: effectiveRole,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  return member ? ok(member) : fail('NOT_FOUND', NOT_FOUND)
}

export async function confirmApproveMember(
  actor: Actor,
  input: { userId: string; role: keyof typeof APPROVAL_ROLES }
): Promise<ServiceResult<ConfirmationTarget>> {
  const member = await memberTarget(actor, input.userId)
  if (!member.ok) return member
  if (member.data.role !== 'UNVERIFIED') {
    return fail('CONFLICT', 'Only pending (UNVERIFIED) users can be approved.')
  }
  return ok({ ...member.data, nextRole: APPROVAL_ROLES[input.role] })
}

export async function confirmMemberRoleChange(
  actor: Actor,
  input: { userId: string; role: Role }
): Promise<ServiceResult<ConfirmationTarget>> {
  const member = await memberTarget(actor, input.userId)
  if (!member.ok) return member
  const refused =
    refuseRoleChange(actor, member.data, input.role) ??
    (await refuseLastOne(member.data, input.role))
  if (refused) return refused
  return ok({ ...member.data, nextRole: input.role })
}

export async function confirmDeleteMember(
  actor: Actor,
  input: { userId: string }
): Promise<ServiceResult<ConfirmationTarget>> {
  const member = await memberTarget(actor, input.userId)
  if (!member.ok) return member
  return (
    refuseMemberDelete(actor, member.data) ??
    (await refuseLastOne(member.data, null)) ??
    member
  )
}

export async function confirmDeleteGeneration(
  actor: Actor,
  input: { generationId: number }
): Promise<ServiceResult<ConfirmationTarget>> {
  const authorization = authorize(actor, 'delete', 'generations')
  if (!authorization.ok) return authorization

  const { generationId } = input
  const [generation] = await db
    .select({ name: generations.name, createdAt: generations.createdAt })
    .from(generations)
    .where(eq(generations.id, generationId))
    .limit(1)
  if (!generation) return fail('NOT_FOUND', NOT_FOUND)
  return ok({
    ...generation,
    id: String(generationId),
    counts: {
      parts: await db.$count(parts, eq(parts.generationsId, generationId)),
      projects: await db.$count(
        projects,
        eq(projects.generationId, generationId)
      ),
    },
  })
}

type GenerationScoped = ConfirmationTarget & { generationId: number | null }

// 파트·프로젝트·세션 삭제는 역할 확인 → 대상 조회 → 기수 범위 확인 순이다. 권한 없는 요청은 ID가 있는지 알 수 없다.
async function generationScopedTarget(
  actor: Actor,
  resource: 'parts' | 'projects' | 'sessions',
  load: () => Promise<GenerationScoped | undefined>
): Promise<ServiceResult<ConfirmationTarget>> {
  const authorization = authorizeRole(actor, 'delete', resource)
  if (!authorization.ok) return authorization

  const target = await load()
  if (!target) return fail('NOT_FOUND', NOT_FOUND)

  const { generationId, ...shown } = target
  const access = await authorizeAccess(actor, 'delete', resource, {
    generationId,
    generationDenied: `You cannot manage ${resource} of this generation.`,
  })
  if (!access.ok) return access
  return ok(shown)
}

export function confirmDeletePart(actor: Actor, input: { partId: number }) {
  return generationScopedTarget(actor, 'parts', async () => {
    const { partId } = input
    const [part] = await db
      .select({
        name: parts.name,
        generationId: parts.generationsId,
        generation: generations.name,
        createdAt: parts.createdAt,
      })
      .from(parts)
      .leftJoin(generations, eq(generations.id, parts.generationsId))
      .where(eq(parts.id, partId))
      .limit(1)
    if (!part) return undefined
    const members = await db.$count(
      usersToParts,
      eq(usersToParts.partId, partId)
    )
    return { ...part, id: String(partId), counts: { members } }
  })
}

export function confirmDeleteProject(
  actor: Actor,
  input: { projectId: string }
) {
  return generationScopedTarget(actor, 'projects', async () => {
    const [project] = await db
      .select({
        name: projects.name,
        nameKo: projects.nameKo,
        generationId: projects.generationId,
        generation: generations.name,
        id: projects.id,
        author: users.name,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .leftJoin(generations, eq(generations.id, projects.generationId))
      .leftJoin(users, eq(users.id, projects.authorId))
      .where(eq(projects.id, input.projectId))
      .limit(1)
    if (!project) return undefined
    const participants = await db.$count(
      usersToProjects,
      eq(usersToProjects.projectId, project.id)
    )
    return { ...project, counts: { participants } }
  })
}

export function confirmDeleteSession(
  actor: Actor,
  input: { sessionId: string }
) {
  return generationScopedTarget(actor, 'sessions', async () => {
    const [session] = await db
      .select({
        name: sessions.name,
        nameKo: sessions.nameKo,
        generationId: parts.generationsId,
        generation: generations.name,
        id: sessions.id,
        part: parts.name,
        startAt: sessions.startAt,
        author: users.name,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .leftJoin(parts, eq(parts.id, sessions.partId))
      .leftJoin(generations, eq(generations.id, parts.generationsId))
      .leftJoin(users, eq(users.id, sessions.authorId))
      .where(eq(sessions.id, input.sessionId))
      .limit(1)
    if (!session) return undefined
    const participants = await db.$count(
      userToSession,
      eq(userToSession.sessionId, session.id)
    )
    return { ...session, counts: { participants } }
  })
}
