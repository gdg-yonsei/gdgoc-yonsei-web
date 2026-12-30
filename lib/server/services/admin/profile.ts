import 'server-only'

import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { users } from '@/db/schema/users'
import { invalidateMemberPublicCache } from '@/lib/server/cache'
import { getMember } from '@/lib/server/fetcher/admin/get-member'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import {
  dropPendingEmailChange,
  reserveEmailChangeRequest,
  startEmailChange,
} from '@/lib/server/services/admin/email-change'
import {
  authorize,
  resolveEmailChange,
} from '@/lib/server/services/admin/authorize'
import {
  UNACCEPTABLE_IMAGE,
  findUnacceptableImages,
  storedImage,
} from '@/lib/server/services/admin/images/shared'
import { verifyUploadedImages } from '@/lib/server/services/admin/images/verify'
import {
  cleanupReplacedProfileImage,
  type MemberRecord,
} from '@/lib/server/services/admin/members'
import {
  fail,
  fromZodError,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { getGenerationNamesForUserId } from '@/lib/server/services/admin/cache-context'
import { memberValidation } from '@/lib/validations/member'

export async function getMyProfile(
  actor: Actor
): Promise<ServiceResult<MemberRecord>> {
  const authorization = authorize(actor, 'get', 'profilePage')
  if (!authorization.ok) return authorization

  const member = await getMember(actor.userId)
  return member ? ok(member) : fail('NOT_FOUND', 'Member not found')
}

/**
 * 본인 프로필을 갱신한다. 본인 프로필에서는 역할을 바꿀 수 없다.
 * `renderedEmail`은 웹 폼이 그려질 때의 이메일이다. 이메일을 바꾸려면 저장된 값과 같아야 한다.
 * LEAD가 아니면 새 이메일은 바로 쓰지 않고 확인 메일을 보낸다(`email-change.ts`). 나머지 필드는 저장한다.
 */
export async function updateMyProfile(
  actor: Actor,
  input: unknown,
  { renderedEmail }: { renderedEmail?: string | null } = {}
): Promise<ServiceResult<{ id: string }>> {
  const authorization = authorize(actor, 'put', 'members', actor.userId)
  if (!authorization.ok) return authorization

  const parsed = memberValidation.safeParse({
    ...(input && typeof input === 'object' ? input : {}),
    role: null,
  })
  if (!parsed.success) return fromZodError(parsed.error)

  const {
    name,
    firstName,
    firstNameKo,
    lastName,
    lastNameKo,
    email,
    githubId,
    instagramId,
    linkedInId,
    major,
    studentId,
    telephone,
    isForeigner,
  } = parsed.data

  const current = await db.query.users.findFirst({
    where: eq(users.id, actor.userId),
    columns: { email: true, image: true },
  })
  if (!current) return fail('NOT_FOUND', 'Member not found')

  if (
    findUnacceptableImages([parsed.data.profileImage], [current.image], 'users')
      .length > 0
  ) {
    return fail('VALIDATION', UNACCEPTABLE_IMAGE, {
      profileImage: [UNACCEPTABLE_IMAGE],
    })
  }
  const emailChange = resolveEmailChange(
    actor,
    { id: actor.userId, role: actor.role },
    {
      stored: current.email,
      submitted: email,
      rendered: renderedEmail,
    }
  )
  if (!emailChange.ok) return emailChange
  const stored = await verifyUploadedImages(
    [parsed.data.profileImage],
    [current.image],
    'users'
  )
  if (!stored.ok) return stored
  // 새 사진은 새 키로 복사됐다. 제출한 URL이 아니라 복사본의 URL을 저장한다.
  const profileImage = storedImage(stored.data, parsed.data.profileImage)
  if (emailChange.data?.kind === 'confirm') {
    const reserved = await reserveEmailChangeRequest(actor.userId)
    if (!reserved.ok) return reserved
  }

  return withDbErrors(
    'admin.profile.update',
    async () => {
      const generationNames = await getGenerationNamesForUserId(actor.userId)

      if (emailChange.data?.kind === 'write') {
        await dropPendingEmailChange(actor.userId)
      }
      await db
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
          isForeigner,
          updatedAt: new Date(),
          image: profileImage,
        })
        .where(eq(users.id, actor.userId))
      if (emailChange.data?.kind === 'confirm') {
        await startEmailChange(actor.userId, emailChange.data.email)
      }

      invalidateMemberPublicCache({
        memberId: actor.userId,
        generationNames,
      })
      await cleanupReplacedProfileImage(
        actor.userId,
        current.image,
        profileImage
      )

      return ok({ id: actor.userId })
    },
    {
      memberId: actor.userId,
    }
  )
}

export async function setSessionNotificationEmail(
  actor: Actor,
  enabled: boolean
): Promise<ServiceResult<{ sessionNotiEmail: boolean }>> {
  const authorization = authorize(actor, 'put', 'members', actor.userId)
  if (!authorization.ok) return authorization

  return withDbErrors(
    'admin.profile.toggle-session-notification',
    async () => {
      await db
        .update(users)
        .set({ sessionNotiEmail: enabled })
        .where(eq(users.id, actor.userId))

      return ok({ sessionNotiEmail: enabled })
    },
    {
      userId: actor.userId,
    }
  )
}
