import 'server-only'

import type { z } from 'zod'
import type { Role } from '@/db/schema/users'

export type { Role }

// MCP 스코프는 읽기 ⊂ 쓰기 ⊂ 관리 순이다. 삭제·역할 변경은 gyms:admin이 필요하다.
export const SCOPES = ['gyms:read', 'gyms:write', 'gyms:admin'] as const
export type Scope = (typeof SCOPES)[number]

// 웹·MCP가 서비스를 공유하므로 쿠키·헤더 대신 호출자가 Actor를 명시적으로 넘긴다.
export type Actor = {
  userId: string
  role: Role
  /** 웹 세션은 스코프 제한이 없다. */
  scopes: Scope[] | 'session'
  via: 'web' | 'mcp'
  clientId?: string
  /** 웹 로그인 세션의 ID. 위험한 동작의 2차 인증을 이 세션에 묶는다. */
  sessionId?: string
}

/** 서비스 실패 종류. HTTP 상태(`http.ts`)와 MCP 오류 코드로 각각 바뀐다. */
export type ServiceErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'SECOND_FACTOR_REQUIRED'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL'

export type ServiceFailure = {
  ok: false
  code: ServiceErrorCode
  message: string
  fieldErrors?: Record<string, string[]>
  /** `SECOND_FACTOR_REQUIRED`일 때 무엇을 확인받아야 하는지(`second-factor/purpose.ts`). */
  purpose?: string
}

/** 폼이 보일 실패. `secondFactor`가 있으면 폼이 확인 창을 띄우고, 확인되면 같은 내용을 다시 제출한다. */
export type ActionError = {
  error: string
  /** 폼 필드 이름마다 그 칸 옆에 보일 문구. 세션·프로젝트 폼(RecordForm)만 쓴다. */
  fieldErrors?: Record<string, string>
  secondFactor?: { purpose: string }
}

export type ServiceResult<T> = { ok: true; data: T } | ServiceFailure

export function ok<T>(data: T): { ok: true; data: T } {
  return { ok: true, data }
}

export function fail(
  code: ServiceErrorCode,
  message: string,
  fieldErrors?: Record<string, string[]>
): ServiceFailure {
  return fieldErrors
    ? { ok: false, code, message, fieldErrors }
    : { ok: false, code, message }
}

// 필드 경로가 없는 zod 오류는 _ 키에 모은다.
export function fieldErrorsFromZod(
  error: z.ZodError
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {}
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_'
    ;(fieldErrors[key] ??= []).push(issue.message)
  }
  return fieldErrors
}

/** zod 검증 실패를 서비스 실패(VALIDATION)로 바꾼다. 첫 오류 문구를 대표 메시지로 쓴다. */
export function fromZodError(error: z.ZodError): ServiceFailure {
  return fail(
    'VALIDATION',
    error.issues[0]?.message ?? 'Validation error',
    fieldErrorsFromZod(error)
  )
}
