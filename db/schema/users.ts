import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { NOW, enumCheck, timestamp } from '@/db/columns'
import { relations, sql } from 'drizzle-orm'
import { usersToParts } from '@/db/schema/users-to-parts'
import { usersToProjects } from '@/db/schema/users-to-projects'
import { userToSession } from '@/db/schema/user-to-session'

// 가입 직후 UNVERIFIED는 운영진 승인 전까지 관리자 화면에 접근할 수 없다.
// 역할별 권한은 lib/server/permission/policy.ts에서 정한다.
export const roleEnum = {
  enumValues: ['MEMBER', 'CORE', 'LEAD', 'ALUMNUS', 'UNVERIFIED'],
} as const

/** `role` 열에 저장되는 값. */
export type StoredRole = (typeof roleEnum.enumValues)[number]

/**
 * 권한을 판단할 때 쓰는 역할. SUPER_ADMIN은 `role` 열이 아니라 `isSuperAdmin`에 저장한다. `role`의 CHECK를 바꾸려면
 * 표를 새로 만들어야 하는데, D1에서는 옛 표를 지울 때 계정·소속 기록이 cascade로 함께 지워진다.
 */
export type Role = StoredRole | 'SUPER_ADMIN'

// 전화번호는 하이픈·공백을 뺀 값으로 저장한다.
export const users = sqliteTable(
  'user',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    // Auth.js는 `emailVerified`에 확인 시각을 저장했지만 Better Auth는 boolean을
    // 요구한다. 예전 값은 그대로 두고, 새 필드는 별도 컬럼에 매핑해 마이그레이션에서 채웠다.
    authjsEmailVerified: timestamp('emailVerified'),
    emailVerified: integer('betterAuthEmailVerified', { mode: 'boolean' })
      .default(false)
      .notNull(),
    image: text('image'),
    firstName: text('firstName'),
    firstNameKo: text('firstNameKo'),
    lastName: text('lastName'),
    lastNameKo: text('lastNameKo'),
    role: text('role', { enum: roleEnum.enumValues })
      .notNull()
      .default('UNVERIFIED'),
    // 켜져 있으면 `role`은 LEAD로 둔다. 이 열을 모르는 옛 Worker로 되돌려도 LEAD로 동작한다.
    isSuperAdmin: integer('isSuperAdmin', { mode: 'boolean' })
      .default(false)
      .notNull(),
    githubId: text('githubId'),
    instagramId: text('instagramId'),
    linkedInId: text('linkedinId'),
    registeredAt: timestamp('registeredAt').default(NOW).notNull(),
    createdAt: timestamp('createdAt').default(NOW).notNull(),
    updatedAt: timestamp('updatedAt').default(NOW).notNull(),
    isForeigner: integer('isForeigner', { mode: 'boolean' })
      .default(false)
      .notNull(),
    major: text('major'),
    studentId: integer('studentId'),
    telephone: text('telephone'),
    sessionNotiEmail: integer('sessionNotiEmail', { mode: 'boolean' })
      .default(true)
      .notNull(),
  },
  (table) => [enumCheck('user_role_check', table.role, roleEnum.enumValues)]
)

/** 조회 결과에 담을 실제 역할. 화면과 권한 판단은 `users.role` 대신 이 값을 읽는다. */
export const effectiveRole = sql<Role>`case when ${users.isSuperAdmin} and ${users.role} = 'LEAD' then 'SUPER_ADMIN' else ${users.role} end`

/** `db.query`로 두 열을 읽었을 때의 실제 역할. */
export function roleOf(user: {
  role: StoredRole
  isSuperAdmin: boolean
}): Role {
  return user.isSuperAdmin && user.role === 'LEAD' ? 'SUPER_ADMIN' : user.role
}

/** 역할을 저장할 때 쓰는 열 값. 두 열은 늘 함께 바꾼다. */
export function storedRole(role: Role): {
  role: StoredRole
  isSuperAdmin: boolean
} {
  return role === 'SUPER_ADMIN'
    ? { role: 'LEAD', isSuperAdmin: true }
    : { role, isSuperAdmin: false }
}

export const usersRelations = relations(users, ({ many }) => ({
  usersToParts: many(usersToParts),
  usersToProjects: many(usersToProjects),
  userToSession: many(userToSession),
}))
