// 관리자 폼 액션은 로그인·권한 실패를 403, 다른 실패를 폼 오류로 돌려주고 성공하면 지역화 경로로 이동한다.
import 'server-only'

import { forbidden, redirect } from 'next/navigation'
import type { AdminMessageKey } from '@/lib/admin-i18n'
import {
  getAdminLocale,
  getAdminMessages,
  getLocalizedAdminPath,
} from '@/lib/admin-i18n/server'
import { resolveAdminGenerationScope } from '@/lib/server/admin-generation-scope'
import {
  fail,
  ok,
  type ActionError,
  type Actor,
  type ServiceErrorCode,
  type ServiceFailure,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import {
  getWebActor,
  toActionError,
} from '@/lib/server/services/admin/web-actor'

export type AdminFormState = ActionError

const RECORD_ERRORS: Partial<Record<ServiceErrorCode, AdminMessageKey>> = {
  NOT_FOUND: 'recordNotFound',
  CONFLICT: 'recordChangedElsewhere',
  RATE_LIMITED: 'recordTooManySaves',
  INTERNAL: 'recordSaveFailed',
}

// 서비스 문구는 MCP도 쓰는 영어다. 세션·프로젝트 폼은 같은 실패를 화면 언어로 다시 쓴다.
// 스키마 검증은 폼이 먼저 하므로(`record-form-rules.ts`) 여기 남는 필드 오류는 서버만 아는 이미지 문제다.
// 폼이 모르는 필드 오류는 원인을 숨기지 않도록 서비스 문구를 그대로 둔다.
async function toRecordFormError(
  failure: ServiceFailure
): Promise<AdminFormState> {
  const t = getAdminMessages(await getAdminLocale())
  const fieldErrors: Record<string, string> = {}
  for (const [path, messages] of Object.entries(failure.fieldErrors ?? {})) {
    // 배열 항목의 오류(`contentImages.0`)도 그 배열의 칸에 보인다.
    const [field = path] = path.split('.')
    fieldErrors[field] ??=
      field === 'mainImage' ? t.recordImageRejected : messages.join(' ')
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { error: t.recordNotSaved, fieldErrors }
  }
  return { error: t[RECORD_ERRORS[failure.code] ?? 'recordScopeChanged'] }
}

// 성공 redirect는 예외로 흐름을 끝내므로 반환값은 항상 실패 상태다.
export async function runAdminFormAction<T>({
  run,
  redirectTo,
  isRecordForm = false,
}: {
  run: (actor: Actor) => Promise<ServiceResult<T>>
  redirectTo: string | ((data: T) => string)
  /** 세션·프로젝트 폼(RecordForm)이면 오류를 화면 언어로, 칸마다 돌려준다. */
  isRecordForm?: boolean
}): Promise<AdminFormState> {
  const actor = await getWebActor()
  if (!actor) {
    return forbidden()
  }

  const result = await run(actor)
  if (!result.ok) {
    // 권한 실패는 여기서 403으로 끝난다.
    const actionError = toActionError(result)
    return isRecordForm ? toRecordFormError(result) : actionError
  }

  const path =
    typeof redirectTo === 'function' ? redirectTo(result.data) : redirectTo
  redirect(await getLocalizedAdminPath(path))
}

// 웹 생성은 전체 범위를 거절하고 현재 선택한 기수만 허용한다. expectedGenerationId도 같아야 한다.
// MCP는 기수를 직접 지정하므로 이 웹 폼 검사를 거치지 않는다.
export async function requireCreationScope(
  actor: Actor,
  expectedGenerationId?: number
): Promise<ServiceResult<number>> {
  const { scope } = await resolveAdminGenerationScope(actor.userId)
  if (
    scope?.kind !== 'generation' ||
    (expectedGenerationId !== undefined &&
      scope.generationId !== expectedGenerationId)
  ) {
    return fail(
      'VALIDATION',
      'Select a specific generation scope before creating data.'
    )
  }
  return ok(scope.generationId)
}
