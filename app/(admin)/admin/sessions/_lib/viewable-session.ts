import 'server-only'

import { cache } from 'react'
import { forbidden, notFound } from 'next/navigation'
import {
  getViewableSession,
  type ViewableSession,
} from '@/lib/server/services/admin/sessions'
import { getWebActor } from '@/lib/server/services/admin/web-actor'

/**
 * 세션을 요청자가 볼 수 있는 범위로 읽는다(서비스 `getViewableSession`). 로그인하지 않았으면 null.
 * metadata와 본문이 같은 판정을 두 번 하지 않도록 요청 안에서 한 번만 실행한다.
 */
export const loadViewableSession = cache(async (sessionId: string) => {
  const actor = await getWebActor()
  return actor ? getViewableSession(actor, sessionId) : null
})

/** 화면용: 세션이 없으면 404, 볼 수 없으면 403으로 중단한다. */
export async function requireViewableSession(
  sessionId: string
): Promise<ViewableSession> {
  const viewable = await loadViewableSession(sessionId)
  if (!viewable) forbidden()
  if (!viewable.ok) {
    if (viewable.code === 'NOT_FOUND') notFound()
    forbidden()
  }
  return viewable.data
}
