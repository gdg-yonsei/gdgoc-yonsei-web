'use server'

import { confirmEmailChange } from '@/lib/server/services/admin/email-change'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

export type EmailChangeState = 'idle' | 'done' | 'failed'

/** 로그인한 본인이 확인 버튼을 눌렀을 때만 주소를 바꾼다. 실패 이유는 구별해 알리지 않는다. */
export async function confirmEmailChangeAction(
  token: string,
  _prev: EmailChangeState
): Promise<EmailChangeState> {
  void _prev
  const actor = await getWebActor()
  if (!actor) return 'failed'
  return (await confirmEmailChange(actor, token)).ok ? 'done' : 'failed'
}
