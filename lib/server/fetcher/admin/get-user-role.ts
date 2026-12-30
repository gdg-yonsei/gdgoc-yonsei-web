// 레이아웃·메뉴·권한 가드가 같은 요청에서 역할을 읽으므로 React cache로 DB 조회를 한 번으로 합친다.
import 'server-only'

import { cache } from 'react'
import type { Role } from '@/db/schema/users'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import { hasVerifiedSession } from '@/lib/server/second-factor/web-session'

/**
 * 웹 요청의 역할. 로그인하지 않았거나 사용자가 없으면 최저 권한 UNVERIFIED다. 최고관리자도 이 로그인에서 2차 인증을
 * 마치기 전에는 UNVERIFIED다. 화면·서버 액션·API가 모두 이 값으로 판단하므로 따로 막지 않아도 권한이 없다.
 */
export const getUserRole = cache(async function getUserRole(
  userId: string | undefined
): Promise<Role> {
  if (!userId) return 'UNVERIFIED'

  const role = await readUserRole(userId)
  return role !== 'SUPER_ADMIN' || (await hasVerifiedSession(userId))
    ? role
    : 'UNVERIFIED'
})
