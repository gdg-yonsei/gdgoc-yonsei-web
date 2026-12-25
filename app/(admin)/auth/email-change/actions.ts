'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAuth, getAuthSession } from '@/auth'
import {
  confirmEmailChange,
  emailChangeSignInPath,
} from '@/lib/server/services/admin/email-change'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

export type EmailChangeState = 'idle' | 'done' | 'failed'

/** 로그인한 본인이 확인 버튼을 눌렀을 때만 주소를 바꾼다. 실패 이유는 구별해 알리지 않는다. */
export async function confirmEmailChangeAction(
  token: string,
  _prev: EmailChangeState
): Promise<EmailChangeState> {
  void _prev
  const [actor, session] = await Promise.all([getWebActor(), getAuthSession()])
  if (!actor || !session) return 'failed'
  const confirmed = await confirmEmailChange(
    actor,
    token,
    session.session.createdAt
  )
  return confirmed.ok ? 'done' : 'failed'
}

/** 로그인한 지 오래된 사람을 로그아웃시키고, 다시 로그인하면 확인 화면으로 돌아오게 한다. */
export async function signInAgainAction(token: string): Promise<void> {
  const auth = await getAuth()
  await auth.api.signOut({ headers: await headers() })
  redirect(emailChangeSignInPath(token))
}
