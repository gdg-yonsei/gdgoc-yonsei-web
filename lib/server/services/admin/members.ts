import 'server-only'

import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { db } from '@/db'
import { isGuardFailure, runBatch, type Statement } from '@/db/batch'
import { oauthClient } from '@/db/schema/oauth'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { roleOf, storedRole, users } from '@/db/schema/users'
import { invalidateMemberPublicCache } from '@/lib/server/cache'
import { getMember } from '@/lib/server/fetcher/admin/get-member'
import {
  getMembers,
  type AdminMemberListItem,
} from '@/lib/server/fetcher/admin/get-members'
import { logger } from '@/lib/server/logger'
import { requireStepUp } from '@/lib/server/second-factor'
import { purposes } from '@/lib/server/second-factor/purpose'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import { cleanupDeletedResource } from '@/lib/server/services/admin/deleted-resource-cleanup'
import {
  dropPendingEmailChange,
  reserveEmailChangeRequest,
  startEmailChange,
} from '@/lib/server/services/admin/email-change'
import {
  authorize,
  canEditMember,
  resolveEmailChange,
  sharesGenerationWith,
} from '@/lib/server/services/admin/authorize'
import {
  MEMBER_CHANGED,
  refuseAppointment,
  refuseLastOne,
  refuseMemberDelete,
  refuseRoleChange,
  roleGuards,
  type MemberTarget,
} from '@/lib/server/services/admin/member-rules'
import { authorizeAccess } from '@/lib/server/services/admin/authorize-access'
import {
  UNACCEPTABLE_IMAGE,
  findUnacceptableImages,
  storedImage,
} from '@/lib/server/services/admin/images/shared'
import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import { resolveRequestedGenerationScope } from '@/lib/server/services/admin/generation-scope'
import {
  fail,
  fromZodError,
  ok,
  type Actor,
  type Role,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { getGenerationNamesForUserId } from '@/lib/server/services/admin/cache-context'
import { acceptMemberValidation } from '@/lib/validations/accept-member'
import { updateMemberProfileImageValidation } from '@/lib/validations/admin-api'
import { memberValidation } from '@/lib/validations/member'

export type MemberInput = z.input<typeof memberValidation>
export type MemberRecord = NonNullable<Awaited<ReturnType<typeof getMember>>>

/** 연락처는 같은 기수·본인·LEAD 에게만 보인다. */
export type MemberDetail = Omit<
  MemberRecord,
  'email' | 'telephone' | 'studentId'
> & {
  email: string | null
  telephone: string | null
  studentId: number | null
}

const NOT_FOUND = 'Member not found'

const APPROVAL_ROLES = {
  member: 'MEMBER',
  core: 'CORE',
  alumni: 'ALUMNUS',
} as const satisfies Record<string, Role>

export async function listMembers(
  actor: Actor,
  {
    generation,
    role,
    query,
  }: {
    generation?: number | 'all' | undefined
    role?: Role | undefined
    query?: string | undefined
  } = {}
): Promise<ServiceResult<AdminMemberListItem[]>> {
  const authorization = authorize(actor, 'get', 'membersPage')
  if (!authorization.ok) return authorization

  const resolved = await resolveRequestedGenerationScope(actor, generation)
  if (!resolved.ok) return resolved
  const scope = resolved.data
  if (!scope) return ok([])

  const needle = query?.trim().toLowerCase()
  const members = (await getMembers(scope)).filter(
    (member) =>
      (!role || member.role === role) &&
      (!needle ||
        [
          member.name,
          member.firstName,
          member.lastName,
          member.firstNameKo,
          member.lastNameKo,
        ].some((value) => value?.toLowerCase().includes(needle)))
  )
  return ok(members)
}

/** 가입 승인을 기다리는(UNVERIFIED) 사용자. 승인 권한이 있는 사람만 본다. */
export async function listPendingMembers(actor: Actor): Promise<
  ServiceResult<
    {
      id: string
      name: string
      email: string
      image: string | null
      createdAt: Date
    }[]
  >
> {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  return ok(
    await db.query.users.findMany({
      where: eq(users.role, 'UNVERIFIED'),
      columns: {
        id: true,
        name: true,
        email: true,
        image: true,
        createdAt: true,
      },
      orderBy: (user, { desc }) => [desc(user.createdAt)],
    })
  )
}

/** 멤버 상세. 같은 기수가 아니면 연락처(이메일·전화·학번)를 가린다. */
export async function getMemberDetail(
  actor: Actor,
  memberId: string
): Promise<ServiceResult<MemberDetail>> {
  // 본인 정보는 멤버 목록 권한이 없어도 볼 수 있다.
  if (memberId !== actor.userId) {
    const authorization = authorize(actor, 'get', 'membersPage')
    if (!authorization.ok) return authorization
  }

  const member = await getMember(memberId)
  if (!member) return fail('NOT_FOUND', NOT_FOUND)

  if (await sharesGenerationWith(actor, memberId)) return ok(member)
  return ok({ ...member, email: null, telephone: null, studentId: null })
}

export async function getMemberForEdit(
  actor: Actor,
  memberId: string
): Promise<ServiceResult<MemberRecord>> {
  const editable = await authorizeMemberEdit(actor, memberId)
  if (!editable.ok) return editable

  const member = await getMember(memberId)
  return member ? ok(member) : fail('NOT_FOUND', NOT_FOUND)
}

// 이메일은 넣지 않는다. MCP 부분 수정이 읽어 둔 주소를 그대로 되돌려 쓰지 않게 한다.
export function memberToInput(detail: MemberRecord): MemberInput {
  return {
    name: detail.name,
    firstName: detail.firstName ?? '',
    firstNameKo: detail.firstNameKo ?? '',
    lastName: detail.lastName ?? '',
    lastNameKo: detail.lastNameKo ?? '',
    githubId: detail.githubId,
    instagramId: detail.instagramId,
    linkedInId: detail.linkedInId,
    major: detail.major,
    studentId: detail.studentId === null ? null : String(detail.studentId),
    telephone: detail.telephone,
    role: null,
    isForeigner: detail.isForeigner,
    profileImage: detail.image,
  }
}

type EditableMember = {
  id: string
  role: Role
  email: string
  image: string | null
}

// 멤버 수정은 정책 표(본인 또는 같은 기수)와 대상 역할 제한을 함께 본다. CORE는 낮은 역할만 고친다.
export async function authorizeMemberEdit(
  actor: Actor,
  memberId: string
): Promise<ServiceResult<EditableMember>> {
  // 대상을 읽기 전에 "같은 기수라면 가능한 역할인지"를 본다. 남의 정보를 고칠 수 없는 역할이
  // 멤버 ID의 존재 여부를 알아내지 못하게 한다.
  const gate = await authorizeAccess(actor, 'put', 'members', {
    ownerId: memberId,
    inGeneration: true,
  })
  if (!gate.ok) return gate

  const found = await db.query.users.findFirst({
    where: eq(users.id, memberId),
    columns: {
      id: true,
      role: true,
      isSuperAdmin: true,
      email: true,
      image: true,
    },
  })
  if (!found) return fail('NOT_FOUND', NOT_FOUND)
  const target = {
    id: found.id,
    role: roleOf(found),
    email: found.email,
    image: found.image ?? null,
  }
  if (!canEditMember(actor, target)) {
    return fail(
      'FORBIDDEN',
      target.role === 'SUPER_ADMIN'
        ? 'Only a super admin can edit a super admin.'
        : 'Only a LEAD can edit members whose role is CORE or LEAD.'
    )
  }
  const access = await authorizeAccess(actor, 'put', 'members', {
    ownerId: memberId,
    inGeneration: await sharesGenerationWith(actor, memberId),
    generationDenied: 'You can only edit members of your own generations.',
  })
  if (!access.ok) return access
  return ok(target)
}

/**
 * 프로필 사진을 바꾸거나 지운 뒤(계정 삭제 포함) 더는 쓰이지 않는 예전 사진을 R2에서 지운다.
 * 사진은 공개 버킷에 있어, 지우지 않으면 주소를 아는 사람이 계속 내려받을 수 있다.
 * 외부 아바타 URL과 다른 행이 아직 쓰는 객체는 `cleanupDeletedResource`가 남긴다.
 * DB는 이미 커밋됐으므로 정리 실패는 로그만 남기고 호출한 작업을 실패로 만들지 않는다.
 */
export async function cleanupReplacedProfileImage(
  userId: string,
  previousImage: string | null | undefined,
  nextImage: string | null | undefined
): Promise<void> {
  if (!previousImage || previousImage === nextImage) return

  try {
    await cleanupDeletedResource({
      dataType: 'users',
      dataId: userId,
      images: [],
      mainImage: previousImage,
      // 캐시는 호출부가 이미 무효화했다.
      invalidateCache: () => undefined,
    })
  } catch (error) {
    logger.error('admin.members.profile-image-cleanup', error, { userId })
  }
}

/** 폼이 보낸 역할 중 실제로 바꿀 값. 권한이 없는 사람이 보낸 값과 그대로인 값은 무시한다. */
function roleToWrite(
  actor: Actor,
  target: MemberTarget,
  submitted: Role | null
): Role | null {
  return submitted &&
    submitted !== target.role &&
    authorize(actor, 'put', 'membersRole').ok
    ? submitted
    : null
}

/** `roleGuards`로 시작하는 batch를 실행한다. 그사이 대상이 바뀌었으면 아무것도 쓰지 않고 CONFLICT다. */
async function runGuarded(
  statements: readonly Statement[]
): Promise<ServiceResult<void>> {
  try {
    await runBatch(statements)
    return ok(undefined)
  } catch (error) {
    if (isGuardFailure(error)) return fail('CONFLICT', MEMBER_CHANGED)
    throw error
  }
}

/** 역할을 바꾸거나 계정을 지울 대상. */
async function findMemberTarget(
  userId: string
): Promise<(MemberTarget & { image: string | null }) | null> {
  const found = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { id: true, role: true, isSuperAdmin: true, image: true },
  })
  return found
    ? { id: found.id, role: roleOf(found), image: found.image }
    : null
}

/**
 * 멤버 정보를 갱신한다. 역할 필드는 역할 변경 권한이 있을 때만 반영하고, 규칙은 `member-rules.ts`가 정한다.
 * `renderedEmail`은 웹 폼이 그려질 때의 이메일이다. 이메일을 바꾸려면 저장된 값과 같아야 한다.
 * LEAD가 아닌 사람이 자기 기록의 이메일을 바꾸면 바로 쓰지 않고 확인 메일을 보낸다(`email-change.ts`).
 * 이때만 `emailChangePending`을 돌려준다.
 */
export async function updateMember(
  actor: Actor,
  memberId: string,
  input: unknown,
  { renderedEmail }: { renderedEmail?: string | null } = {}
): Promise<ServiceResult<{ id: string; emailChangePending?: true }>> {
  const editable = await authorizeMemberEdit(actor, memberId)
  if (!editable.ok) return editable
  const target = editable.data

  const parsed = memberValidation.safeParse(input)
  if (!parsed.success) return fromZodError(parsed.error)

  const nextRole = roleToWrite(actor, target, parsed.data.role)
  if (nextRole) {
    const refused =
      refuseRoleChange(actor, target, nextRole) ??
      (await refuseAppointment(target, nextRole)) ??
      (await refuseLastOne(target, nextRole))
    if (refused) return refused
  }

  const emailChange = resolveEmailChange(actor, target, {
    stored: target.email,
    submitted: parsed.data.email,
    rendered: renderedEmail,
  })
  if (!emailChange.ok) return emailChange
  if (
    findUnacceptableImages([parsed.data.profileImage], [target.image], 'users')
      .length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      profileImage: [UNACCEPTABLE_IMAGE],
    })
  }
  // 남의 역할이나 로그인 이메일을 바꾸는 저장만 확인받는다. 사진을 새 키로 복사하기 전에 확인해야 다시 제출할 수 있다.
  const newEmail =
    emailChange.data?.kind === 'write'
      ? emailChange.data.values.email
      : undefined
  if (memberId !== actor.userId && (nextRole || newEmail)) {
    const confirmed = await requireStepUp(
      actor,
      purposes.updateMember(memberId, {
        ...(nextRole ? { role: nextRole } : {}),
        ...(newEmail ? { email: newEmail } : {}),
      })
    )
    if (!confirmed.ok) return confirmed
  }
  const stored = await verifyUploadedImages(
    [parsed.data.profileImage],
    [target.image],
    'users'
  )
  if (!stored.ok) return stored
  // 새 사진은 새 키로 복사됐다. 제출한 URL이 아니라 복사본의 URL을 저장한다.
  const profileImage = storedImage(stored.data, parsed.data.profileImage)
  // 확인이 필요한 변경은 본인 기록에서만 나온다(`resolveEmailChange`).
  const pendingEmail =
    emailChange.data?.kind === 'confirm' ? emailChange.data.email : null
  if (pendingEmail) {
    const reserved = await reserveEmailChangeRequest(memberId)
    if (!reserved.ok) return reserved
  }

  const {
    name,
    firstName,
    firstNameKo,
    lastName,
    lastNameKo,
    githubId,
    instagramId,
    linkedInId,
    major,
    studentId,
    telephone,
    isForeigner,
  } = parsed.data

  return withDbErrors(
    'admin.members.update',
    async () => {
      const generationNames = await getGenerationNamesForUserId(memberId)

      if (emailChange.data?.kind === 'write') {
        await dropPendingEmailChange(memberId)
      }
      const update = db
        .update(users)
        .set({
          name,
          firstName,
          firstNameKo,
          lastName,
          lastNameKo,
          // 확인이 필요한 주소는 여기서 쓰지 않는다.
          ...(emailChange.data?.kind === 'write'
            ? emailChange.data.values
            : {}),
          githubId,
          instagramId,
          linkedInId,
          major,
          studentId: studentId ? Number(studentId) : null,
          // 지운 번호는 null로 써야 한다. undefined는 UPDATE에서 빠져 예전 번호가 남는다.
          telephone: telephone
            ? telephone.replaceAll('-', '').replaceAll(' ', '')
            : null,
          ...(nextRole ? storedRole(nextRole) : {}),
          updatedAt: new Date(),
          isForeigner,
          image: profileImage,
        })
        .where(eq(users.id, memberId))
      const written = await runGuarded([
        ...roleGuards(target, nextRole ?? target.role),
        update,
      ])
      if (!written.ok) return written
      if (pendingEmail) await startEmailChange(memberId, pendingEmail)

      invalidateMemberPublicCache({
        memberId,
        generationNames,
      })
      await cleanupReplacedProfileImage(memberId, target.image, profileImage)

      return ok(
        pendingEmail
          ? { id: memberId, emailChangePending: true }
          : { id: memberId }
      )
    },
    {
      memberId,
    }
  )
}

// 프로필 이미지 변경도 멤버 수정 권한을 먼저 확인한 뒤 입력을 검증한다.
export async function updateMemberProfileImage(
  actor: Actor,
  memberId: string,
  input: unknown
): Promise<ServiceResult<{ id: string }>> {
  const editable = await authorizeMemberEdit(actor, memberId)
  if (!editable.ok) return editable

  const parsed = updateMemberProfileImageValidation.safeParse(input)
  if (!parsed.success) return fromZodError(parsed.error)
  if (
    findUnacceptableImages(
      [parsed.data.profileImage],
      [editable.data.image],
      'users'
    ).length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      profileImage: [UNACCEPTABLE_IMAGE],
    })
  }
  const stored = await verifyUploadedImages(
    [parsed.data.profileImage],
    [editable.data.image],
    'users'
  )
  if (!stored.ok) return stored
  // 새 사진은 새 키로 복사됐다. 제출한 URL이 아니라 복사본의 URL을 저장한다.
  const profileImage = storedImage(stored.data, parsed.data.profileImage)

  return withDbErrors(
    'api.admin.members.profile-image',
    async () => {
      const generationNames = await getGenerationNamesForUserId(memberId)

      const written = await runGuarded([
        ...roleGuards(editable.data, editable.data.role),
        db
          .update(users)
          .set({ image: profileImage })
          .where(eq(users.id, memberId)),
      ])
      if (!written.ok) return written

      invalidateMemberPublicCache({ memberId, generationNames })
      await cleanupReplacedProfileImage(
        memberId,
        editable.data.image,
        profileImage
      )

      return ok({ id: memberId })
    },
    { memberId },
    'Failed to update the profile image'
  )
}

async function setRole(
  target: MemberTarget,
  role: Role,
  scope: string
): Promise<ServiceResult<{ id: string; role: Role }>> {
  const userId = target.id
  return withDbErrors(
    scope,
    async () => {
      const generationNames = await getGenerationNamesForUserId(userId)

      const written = await runGuarded([
        ...roleGuards(target, role),
        db.update(users).set(storedRole(role)).where(eq(users.id, userId)),
      ])
      if (!written.ok) return written

      invalidateMemberPublicCache({
        memberId: userId,
        generationNames,
      })

      return ok({ id: userId, role })
    },
    {
      userId,
    }
  )
}

export async function approveMember(
  actor: Actor,
  input: unknown
): Promise<ServiceResult<{ id: string; role: Role }>> {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  const parsed = acceptMemberValidation.safeParse(input)
  if (!parsed.success) return fromZodError(parsed.error)

  const target = await findMemberTarget(parsed.data.userId)
  if (!target) return fail('NOT_FOUND', NOT_FOUND)
  if (target.role !== 'UNVERIFIED') {
    return fail('CONFLICT', 'Only pending (UNVERIFIED) users can be approved.')
  }

  return setRole(
    target,
    APPROVAL_ROLES[parsed.data.role],
    'admin.members.accept'
  )
}

/** 멤버 역할을 바꾼다. 누가 누구를 바꿀 수 있는지는 `member-rules.ts`가 정한다. */
export async function updateMemberRole(
  actor: Actor,
  { userId, role }: { userId: string; role: Role }
): Promise<ServiceResult<{ id: string; role: Role }>> {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  const target = await findMemberTarget(userId)
  if (!target) return fail('NOT_FOUND', NOT_FOUND)
  const refused =
    refuseRoleChange(actor, target, role) ??
    (await refuseAppointment(target, role)) ??
    (await refuseLastOne(target, role))
  if (refused) return refused
  const confirmed = await requireStepUp(
    actor,
    purposes.changeRole(userId, role)
  )
  if (!confirmed.ok) return confirmed

  return setRole(target, role, 'admin.members.role')
}

/**
 * 계정을 지운다(가입 거절 포함). 그 사람이 쓴 세션과 프로젝트는 남기고 지우는 사람을 작성자로 바꾼다.
 * 작성자 외래 키가 삭제를 막으므로 한 batch로 실행한다.
 */
export async function deleteMember(
  actor: Actor,
  userId: string
): Promise<ServiceResult<{ id: string }>> {
  const authorization = authorize(actor, 'put', 'membersRole')
  if (!authorization.ok) return authorization

  if (!userId.trim()) return fail('VALIDATION', 'User Id is required')
  const target = await findMemberTarget(userId)
  if (!target) return fail('NOT_FOUND', NOT_FOUND)
  const refused =
    refuseMemberDelete(actor, target) ?? (await refuseLastOne(target, null))
  if (refused) return refused
  const confirmed = await requireStepUp(actor, purposes.deleteMember(userId))
  if (!confirmed.ok) return confirmed

  return withDbErrors(
    'admin.members.delete',
    async () => {
      const generationNames = await getGenerationNamesForUserId(userId)

      const deleted = await runGuarded([
        ...roleGuards(target, null),
        db
          .update(sessions)
          .set({ authorId: actor.userId })
          .where(eq(sessions.authorId, userId)),
        db
          .update(projects)
          .set({ authorId: actor.userId })
          .where(eq(projects.authorId, userId)),
        // 이 사람의 브라우저에서 등록된 AI 클라이언트는 다른 사람도 연결해 쓰고 있을 수 있다.
        db
          .update(oauthClient)
          .set({ userId: null })
          .where(eq(oauthClient.userId, userId)),
        db.delete(users).where(eq(users.id, userId)),
      ])
      if (!deleted.ok) return deleted
      await dropPendingEmailChange(userId)

      invalidateMemberPublicCache({
        memberId: userId,
        generationNames,
      })
      await cleanupReplacedProfileImage(userId, target.image, null)

      return ok({ id: userId })
    },
    {
      userId,
    }
  )
}
