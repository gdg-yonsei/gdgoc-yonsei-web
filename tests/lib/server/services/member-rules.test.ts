// @vitest-environment node
// LEAD와 최고관리자 사이의 규칙은 동시에 온 쓰기까지 지켜야 하므로 실제 D1로 확인한다.
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { passkeys } from '@/db/schema/authenticators'
import { generations } from '@/db/schema/generations'
import { oauthClient } from '@/db/schema/oauth'
import { projects } from '@/db/schema/projects'
import { sessions } from '@/db/schema/sessions'
import { roleOf, storedRole, users, type Role } from '@/db/schema/users'
import {
  getTestDb,
  interleave,
  emptyTables,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => {
  const helper = await import('@/tests/helpers/d1-test-db')
  return { db: (await helper.getTestDb()).db }
})
vi.mock('@/lib/server/cache', () => ({ invalidateMemberPublicCache: vi.fn() }))
vi.mock('@/lib/server/services/admin/deleted-resource-cleanup', () => ({
  cleanupDeletedResource: vi.fn(async () => undefined),
}))

import { registerPasskey } from '@/tests/lib/server/second-factor/fixtures'
import { memberValidation } from '@/lib/validations/member'
import {
  deleteMember,
  updateMember,
  updateMemberProfileImage,
  updateMemberRole,
} from '@/lib/server/services/admin/members'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import { purposes } from '@/lib/server/second-factor/purpose'
import { saveGrant } from '@/lib/server/second-factor/store'
import type { Actor, ServiceResult } from '@/lib/server/services/admin/types'

const web = (userId: string, role: Role): Actor => ({
  userId,
  role,
  scopes: 'session',
  via: 'web',
  sessionId: `${userId}-login`,
})

/** 화면처럼, 확인을 요구받으면 바로 그 동작을 확인하고 같은 요청을 다시 보낸다. */
async function confirming<T>(
  actor: Actor,
  run: () => Promise<ServiceResult<T>>
): Promise<ServiceResult<T>> {
  const first = await run()
  if (first.ok || !first.purpose) return first
  await saveGrant(actor.sessionId!, first.purpose)
  return run()
}

async function add(id: string, role: Role) {
  const { db } = await getTestDb()
  await db
    .insert(users)
    .values({ id, name: id, email: `${id}@example.com`, ...storedRole(role) })
}

async function roles() {
  const { db } = await getTestDb()
  const found = await db.select().from(users).orderBy(users.id)
  return Object.fromEntries(found.map((user) => [user.id, roleOf(user)]))
}

const form = (role: Role | null, email?: string) => ({
  name: 'Name',
  firstName: 'First',
  firstNameKo: '이름',
  lastName: 'Last',
  lastNameKo: '성',
  ...(email ? { email } : {}),
  githubId: null,
  instagramId: null,
  linkedInId: null,
  major: null,
  studentId: null,
  telephone: null,
  role,
  isForeigner: false,
  profileImage: null,
})

beforeEach(async () => {
  await emptyTables()
  await add('lead', 'LEAD')
  await add('lead2', 'LEAD')
  await add('member', 'MEMBER')
})

// 웹 폼과 MCP 도구는 서로 다른 함수로 역할을 바꾸지만 같은 규칙을 따라야 한다.
describe.each([
  [
    'the member form',
    (actor: Actor, userId: string, role: Role) =>
      confirming(actor, () => updateMember(actor, userId, form(role))),
  ],
  [
    'the role tool',
    (actor: Actor, userId: string, role: Role) =>
      confirming(actor, () => updateMemberRole(actor, { userId, role })),
  ],
])('changing roles through %s', (_name, change) => {
  it('lets a LEAD appoint another LEAD', async () => {
    expect((await change(web('lead', 'LEAD'), 'member', 'LEAD')).ok).toBe(true)
    expect(await roles()).toMatchObject({ member: 'LEAD' })
  })

  it('does not let a LEAD lower another LEAD', async () => {
    expect(await change(web('lead', 'LEAD'), 'lead2', 'CORE')).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(await roles()).toMatchObject({ lead2: 'LEAD' })
  })

  it('lets a LEAD step down while another LEAD remains', async () => {
    expect((await change(web('lead', 'LEAD'), 'lead', 'CORE')).ok).toBe(true)
    expect(await roles()).toMatchObject({ lead: 'CORE', lead2: 'LEAD' })
  })

  it('keeps the last LEAD, not counting super admins', async () => {
    await add('super', 'SUPER_ADMIN')
    expect((await change(web('lead2', 'LEAD'), 'lead2', 'CORE')).ok).toBe(true)
    for (const [actor, next] of [
      [web('lead', 'LEAD'), 'MEMBER'],
      [web('super', 'SUPER_ADMIN'), 'CORE'],
    ] as const) {
      expect(await change(actor, 'lead', next)).toMatchObject({
        ok: false,
        code: 'CONFLICT',
      })
    }
    expect(await roles()).toMatchObject({ lead: 'LEAD' })
  })

  it('keeps one LEAD when the last two step down at the same time', async () => {
    interleave(/update "user"/i, async () => {
      await (
        await getTestDb()
      ).d1
        .prepare(`update user set role = 'CORE' where id = 'lead2'`)
        .run()
    })
    expect(await change(web('lead', 'LEAD'), 'lead', 'CORE')).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
    expect(takePendingInterleave()).toBe(false)
    expect(await roles()).toMatchObject({ lead: 'LEAD', lead2: 'CORE' })
  })

  it('does not overwrite a role that changed after it was checked', async () => {
    interleave(/update "user"/i, async () => {
      await (
        await getTestDb()
      ).d1
        .prepare(`update user set role = 'LEAD' where id = 'member'`)
        .run()
    })
    expect(await change(web('lead', 'LEAD'), 'member', 'CORE')).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
    expect(await roles()).toMatchObject({ member: 'LEAD' })
  })

  it('keeps super admins out of reach of a LEAD', async () => {
    await add('super', 'SUPER_ADMIN')
    for (const role of ['MEMBER', 'LEAD'] as const) {
      expect(await change(web('lead', 'LEAD'), 'super', role)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    }
    expect(
      await change(web('lead', 'LEAD'), 'lead', 'SUPER_ADMIN')
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(await roles()).toMatchObject({ super: 'SUPER_ADMIN', lead: 'LEAD' })
  })

  it('lets a super admin lower a LEAD and another super admin, but not themselves', async () => {
    await add('super', 'SUPER_ADMIN')
    await add('super2', 'SUPER_ADMIN')
    const actor = web('super', 'SUPER_ADMIN')
    expect((await change(actor, 'lead2', 'MEMBER')).ok).toBe(true)
    expect((await change(actor, 'super2', 'LEAD')).ok).toBe(true)
    expect(await change(actor, 'super', 'LEAD')).toMatchObject({
      ok: false,
      code: 'CONFLICT',
    })
    expect(await roles()).toEqual({
      lead: 'LEAD',
      lead2: 'MEMBER',
      member: 'MEMBER',
      super: 'SUPER_ADMIN',
      super2: 'LEAD',
    })
  })

  it('keeps one super admin when two lower each other at the same time', async () => {
    await add('super', 'SUPER_ADMIN')
    await add('super2', 'SUPER_ADMIN')
    interleave(/update "user"/i, async () => {
      await (
        await getTestDb()
      ).d1
        .prepare(`update user set isSuperAdmin = 0 where id = 'super'`)
        .run()
    })
    expect(
      await change(web('super', 'SUPER_ADMIN'), 'super2', 'LEAD')
    ).toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(await roles()).toMatchObject({ super2: 'SUPER_ADMIN' })
  })
})

describe('appointing a super admin', () => {
  it('needs a registered second factor', async () => {
    await add('super', 'SUPER_ADMIN')
    const actor = web('super', 'SUPER_ADMIN')
    const appoint = () =>
      confirming(actor, () => updateMember(actor, 'lead', form('SUPER_ADMIN')))

    expect(await appoint()).toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(await roles()).toMatchObject({ lead: 'LEAD' })

    await registerPasskey('lead', { userVerified: false })
    expect(await appoint()).toMatchObject({ ok: false, code: 'CONFLICT' })

    await registerPasskey('lead')
    expect((await appoint()).ok).toBe(true)
    expect(await roles()).toMatchObject({ lead: 'SUPER_ADMIN' })
  })

  it('does not appoint someone who removes the last method meanwhile', async () => {
    await add('super', 'SUPER_ADMIN')
    await registerPasskey('lead')
    const actor = web('super', 'SUPER_ADMIN')
    interleave(/update "user"/i, async () => {
      const { db } = await getTestDb()
      await db.delete(passkeys).where(eq(passkeys.userId, 'lead'))
    })
    expect(
      await confirming(actor, () =>
        updateMember(actor, 'lead', form('SUPER_ADMIN'))
      )
    ).toMatchObject({ ok: false, code: 'CONFLICT' })
    expect(takePendingInterleave()).toBe(false)
    expect(await roles()).toMatchObject({ lead: 'LEAD' })
  })
})

// 이 기능이 없는 옛 Worker로 되돌린 동안에는 `role`만 바뀐다.
describe('a super admin whose role an older version lowered', () => {
  it('is not a super admin and can be managed again', async () => {
    await add('super', 'SUPER_ADMIN')
    await add('old', 'SUPER_ADMIN')
    const { db } = await getTestDb()
    await db.update(users).set({ role: 'MEMBER' }).where(eq(users.id, 'old'))

    expect(await roles()).toMatchObject({ old: 'MEMBER' })
    expect(await readUserRole('old')).toBe('MEMBER')
    const actor = web('lead', 'LEAD')
    expect((await updateMember(actor, 'old', form('CORE'))).ok).toBe(true)
    const [row] = await db.select().from(users).where(eq(users.id, 'old'))
    expect(row).toMatchObject({ role: 'CORE', isSuperAdmin: false })
  })
})

describe('editing members', () => {
  it('asks again only when the role or the email changes', async () => {
    await add('super', 'SUPER_ADMIN')
    const actor = web('super', 'SUPER_ADMIN')
    expect((await updateMember(actor, 'lead', form('LEAD'))).ok).toBe(true)
    expect(await updateMember(actor, 'lead2', form('CORE'))).toMatchObject({
      code: 'SECOND_FACTOR_REQUIRED',
      purpose: purposes.updateMember('lead2', { role: 'CORE' }),
    })
    expect(await roles()).toMatchObject({ lead2: 'LEAD' })
  })

  it('does not write over someone promoted meanwhile', async () => {
    for (const edit of [
      () =>
        updateMember(
          web('lead', 'LEAD'),
          'member',
          form(null, 'new@example.com'),
          { renderedEmail: 'member@example.com' }
        ),
      () =>
        updateMemberProfileImage(web('lead', 'LEAD'), 'member', {
          profileImage: 'https://example.com/me.png',
        }),
    ]) {
      const { db } = await getTestDb()
      await db
        .update(users)
        .set({ ...storedRole('MEMBER'), image: 'https://example.com/me.png' })
        .where(eq(users.id, 'member'))
      interleave(/update "user"/i, async () => {
        await db
          .update(users)
          .set(storedRole('SUPER_ADMIN'))
          .where(eq(users.id, 'member'))
      })
      expect(await edit()).toMatchObject({ ok: false, code: 'CONFLICT' })
      expect(takePendingInterleave()).toBe(false)
    }
    const { db } = await getTestDb()
    const [row] = await db.select().from(users).where(eq(users.id, 'member'))
    expect(row!.email).toBe('member@example.com')
  })

  it('does not let a LEAD edit a super admin', async () => {
    await add('super', 'SUPER_ADMIN')
    expect(
      await updateMember(web('lead', 'LEAD'), 'super', form(null))
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('still lets a LEAD edit the profile of another LEAD', async () => {
    expect(
      (await updateMember(web('lead', 'LEAD'), 'lead2', form('LEAD'))).ok
    ).toBe(true)
  })

  it('lets only a super admin change the sign-in email of another LEAD', async () => {
    const options = { renderedEmail: 'lead2@example.com' }
    const input = form(null, 'new@example.com')
    expect(
      await updateMember(web('lead', 'LEAD'), 'lead2', input, options)
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })

    await add('super', 'SUPER_ADMIN')
    const actor = web('super', 'SUPER_ADMIN')
    expect(await updateMember(actor, 'lead2', input, options)).toMatchObject({
      ok: false,
      code: 'SECOND_FACTOR_REQUIRED',
    })
    expect(
      (
        await confirming(actor, () =>
          updateMember(actor, 'lead2', input, options)
        )
      ).ok
    ).toBe(true)
  })

  it('accepts SUPER_ADMIN only from the web form', async () => {
    expect(memberValidation.safeParse(form('SUPER_ADMIN')).success).toBe(true)
    const { memberTools } = await import('@/lib/mcp/tools/members')
    const tool = memberTools.find(({ name }) => name === 'update_member_role')!
    expect(
      tool.input.safeParse({ userId: 'member', role: 'SUPER_ADMIN' }).success
    ).toBe(false)
  })
})

describe('deleting members', () => {
  it('lets a LEAD delete lower members but not a LEAD or a super admin', async () => {
    await add('super', 'SUPER_ADMIN')
    const actor = web('lead', 'LEAD')
    expect((await deleteMember(actor, 'member')).ok).toBe(true)
    for (const id of ['lead2', 'super']) {
      expect(await deleteMember(actor, id)).toMatchObject({
        ok: false,
        code: 'FORBIDDEN',
      })
    }
    expect(Object.keys(await roles())).toEqual(['lead', 'lead2', 'super'])
  })

  it('lets a super admin delete a LEAD, but not the last one or themselves', async () => {
    await add('super', 'SUPER_ADMIN')
    const actor = web('super', 'SUPER_ADMIN')
    // 확인은 동작마다 새로 받는다. 다른 사람의 삭제를 확인한 것으로는 지울 수 없다.
    await saveGrant(actor.sessionId!, purposes.deleteMember('member'))
    expect(await deleteMember(actor, 'lead2')).toMatchObject({
      ok: false,
      code: 'SECOND_FACTOR_REQUIRED',
      purpose: purposes.deleteMember('lead2'),
    })
    expect(await roles()).toMatchObject({ lead2: 'LEAD' })
    expect(
      (await confirming(actor, () => deleteMember(actor, 'lead2'))).ok
    ).toBe(true)
    for (const id of ['lead', 'super']) {
      expect(await deleteMember(actor, id)).toMatchObject({
        ok: false,
        code: 'CONFLICT',
      })
    }
    expect(Object.keys(await roles())).toEqual(['lead', 'member', 'super'])
  })

  it('answers NOT_FOUND for an account that does not exist', async () => {
    expect(await deleteMember(web('lead', 'LEAD'), 'ghost')).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('keeps the AI clients they registered, which others may use', async () => {
    const { db } = await getTestDb()
    await db.insert(oauthClient).values({
      id: 'c1',
      clientId: 'client-1',
      userId: 'member',
      redirectUris: ['https://client.example/callback'],
    })
    expect((await deleteMember(web('lead', 'LEAD'), 'member')).ok).toBe(true)
    expect(
      await db.select({ userId: oauthClient.userId }).from(oauthClient)
    ).toEqual([{ userId: null }])
  })

  it('keeps what the member wrote and hands it to the person deleting them', async () => {
    const { db } = await getTestDb()
    await db
      .insert(generations)
      .values({ id: 1, name: '26-27', startDate: '2026-09-01' })
    await db.insert(sessions).values({
      id: 's1',
      name: 'Session',
      nameKo: '세션',
      authorId: 'member',
    })
    await db
      .insert(projects)
      .values({ id: 'p1', name: 'P', authorId: 'member', generationId: 1 })

    expect((await deleteMember(web('lead', 'LEAD'), 'member')).ok).toBe(true)

    const [session] = await db
      .select({ authorId: sessions.authorId })
      .from(sessions)
      .where(eq(sessions.id, 's1'))
    const [project] = await db
      .select({ authorId: projects.authorId })
      .from(projects)
      .where(eq(projects.id, 'p1'))
    expect([session, project]).toEqual([
      { authorId: 'lead' },
      { authorId: 'lead' },
    ])
  })
})
