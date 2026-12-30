'use server'

import { forbidden, redirect } from 'next/navigation'
import {
  getAdminLocale,
  getAdminMessages,
  getLocalizedAdminPath,
} from '@/lib/admin-i18n/server'
import {
  ACTION_REQUESTS_PATH,
  confirmActionRequest,
  rejectActionRequest,
} from '@/lib/mcp/action-requests'
import { ALL_TOOLS } from '@/lib/mcp/tools'
import type { ActionError } from '@/lib/server/services/admin/types'
import {
  getWebActor,
  toActionError,
} from '@/lib/server/services/admin/web-actor'

export type McpRequestDecisionState = ActionError

/**
 * 요청을 확정하거나 거절한다. 로그인한 본인의 요청만 처리하며, 확정은 지금 DB의 역할로 원래 작업을 실행한다.
 * 실패한 이유는 폼에 보이고, 처리되면 목록으로 돌아가 다음 요청을 이어서 볼 수 있다.
 */
export async function decideMcpRequestAction(
  _previousState: McpRequestDecisionState,
  formData: FormData
): Promise<McpRequestDecisionState> {
  const actor = await getWebActor()
  if (!actor) return forbidden()

  const t = getAdminMessages(await getAdminLocale())
  const requestId = formData.get('requestId')
  const decision = formData.get('decision')
  const shown = formData.get('shown')
  if (
    typeof requestId !== 'string' ||
    (decision !== 'confirm' && decision !== 'reject')
  ) {
    return { error: t.mcpRequestGone }
  }

  // Server Action이므로 서비스의 캐시 무효화는 updateTag로 돈다(runWithRouteHandlerInvalidation으로 감싸지 않는다).
  const result =
    decision === 'confirm'
      ? await confirmActionRequest(
          actor,
          requestId,
          typeof shown === 'string' ? shown : '',
          ALL_TOOLS
        )
      : await rejectActionRequest(actor, requestId)
  if (!result.ok) {
    if (result.code === 'SECOND_FACTOR_REQUIRED') return toActionError(result)
    if (result.code === 'NOT_FOUND') return { error: t.mcpRequestGone }
    if (result.code === 'FORBIDDEN') return { error: t.mcpRequestForbidden }
    return { error: `${t.mcpRequestFailed} ${result.message}` }
  }

  redirect(await getLocalizedAdminPath(ACTION_REQUESTS_PATH))
}
