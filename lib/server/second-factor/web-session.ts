// 이 웹 요청의 로그인 세션이 2차 인증을 마쳤는지. auth.ts가 부르는 훅은 이 파일을 쓰지 않는다(서로 import하게 된다).
import 'server-only'

import { cache } from 'react'
import { redirect } from 'next/navigation'
import { getAuthSession } from '@/auth'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import { isSessionVerified } from '@/lib/server/second-factor'
import { secondFactorPath } from '@/lib/server/second-factor/return-path'

/** 이 요청의 로그인 세션이 그 사용자의 것이고 2차 인증을 마쳤는지. */
export async function hasVerifiedSession(userId: string): Promise<boolean> {
  const session = await getAuthSession()
  return (
    session?.user.id === userId && (await isSessionVerified(session.session.id))
  )
}

/** 최고관리자가 로그인했지만 아직 2차 인증을 마치지 않았는지. */
export const isSecondFactorPending = cache(async (): Promise<boolean> => {
  const userId = (await getAuthSession())?.user.id
  return (
    userId !== undefined &&
    (await readUserRole(userId)) === 'SUPER_ADMIN' &&
    !(await hasVerifiedSession(userId))
  )
})

/** 2차 인증을 기다리는 최고관리자를 확인 화면으로 보낸다. 확인한 뒤에는 `next`로 돌아온다. */
export async function requireSecondFactor(next: string): Promise<void> {
  if (await isSecondFactorPending()) redirect(secondFactorPath(next))
}
