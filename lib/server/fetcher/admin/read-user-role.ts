import 'server-only'

import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { effectiveRole, users, type Role } from '@/db/schema/users'

/**
 * DB에 저장된 역할. 사용자가 없으면 최저 권한 UNVERIFIED다. 로그인 세션을 보지 않으므로 웹 화면과 서비스는
 * 2차 인증까지 확인하는 `getUserRole`을 써야 한다.
 */
export async function readUserRole(userId: string): Promise<Role> {
  const [user] = await db
    .select({ role: effectiveRole })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)

  return user?.role ?? 'UNVERIFIED'
}
