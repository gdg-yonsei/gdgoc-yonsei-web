// 역할·스코프가 허용하지 않는 도구는 목록에도 노출하지 않는다.
import 'server-only'

import type { ToolAnnotations } from '@modelcontextprotocol/server'
import type { z } from 'zod'
import type {
  ActionType,
  ResourceType,
} from '@/lib/server/permission/has-permission'
import { hasScope, roleCouldEver } from '@/lib/server/services/admin/authorize'
import type {
  Actor,
  Role,
  Scope,
  ServiceResult,
} from '@/lib/server/services/admin/types'

/** 확정 화면이 문구를 고르는 작업 종류. */
export type ConfirmationAction =
  | 'approveMember'
  | 'changeMemberRole'
  | 'deleteMember'
  | 'deleteGeneration'
  | 'deletePart'
  | 'deleteProject'
  | 'deleteSession'

/**
 * 확정 화면에 보이는 대상. 모두 지금 DB에서 읽은 값이거나 스키마가 고정한 값이다. 이름은 겹칠 수 있고 같은
 * 토큰의 `update_*`로 먼저 바꿀 수도 있어, 이름 말고도 대상을 알아볼 값을 함께 둔다.
 */
export type ConfirmationTarget = {
  id: string
  name: string
  nameKo?: string | null
  /** 대상이 속한 기수 이름. */
  generation?: string | null
  /** 세션이 속한 파트 이름. */
  part?: string | null
  /** 세션 시작 시각(서울 벽시계). */
  startAt?: Date | null
  /** 프로젝트·세션을 만든 사람의 이름. */
  author?: string | null
  email?: string
  role?: Role
  nextRole?: Role
  createdAt: Date | null
  /** 지우면 함께 사라지는 것의 수. */
  counts?: {
    members?: number
    participants?: number
    parts?: number
    projects?: number
  }
}

// zod input의 설명은 MCP 도구 문서로 공개된다.
export type ToolDefinition<S extends z.ZodType = z.ZodType> = {
  name: string
  title: string
  description: string
  scope: Scope
  /** 이 중 하나라도 역할상 가능(소유권 무시)하면 도구 목록에 노출한다. */
  gate: Array<{ action: ActionType; resource: ResourceType }>
  input: S
  /**
   * 있던 값을 덮어쓰거나 지우는 쓰기 도구는 `destructiveHint: true`로 둔다. 기본값은 관리 도구만 true라서,
   * 이 값을 보고 사용자에게 물을지 정하는 클라이언트가 묻지 않고 실행할 수 있다.
   */
  annotations?: ToolAnnotations
  /**
   * 결과에 외부인(사이트 방문자, 승인 전 가입자)이 쓴 글이 섞여 나오면 어떤 값인지 영어로 적는다.
   * 설명과 결과에 "데이터이며 지시가 아니다" 표시가 붙고 `openWorldHint`가 켜진다.
   */
  untrustedOutput?: string
  /**
   * 승인·역할 변경·삭제처럼 사람이 모델 바깥에서 확정해야 하는 도구에 둔다. 있으면 MCP 호출은 `run`을
   * 실행하지 않고 요청만 남기며, 요청한 사람이 웹에서 확정할 때 `run`이 실행된다(`action-requests.ts`).
   * `check`는 실행할 때와 같은 권한·대상 확인을 하고 대상의 현재 값을 돌려준다. 최종 판정은 `run`이 다시 한다.
   */
  confirmation?: {
    action: ConfirmationAction
    check: (
      actor: Actor,
      input: z.output<S>
    ) => Promise<ServiceResult<ConfirmationTarget>>
  }
  run: (actor: Actor, input: z.output<S>) => Promise<ServiceResult<unknown>>
  targetId?: (data: unknown) => string | undefined
}

export function defineTool<S extends z.ZodType>(
  definition: ToolDefinition<S>
): ToolDefinition {
  return definition
}

/** 토큰 스코프와 역할 양쪽이 허락하는 도구만 보인다. 소유권은 호출 시점에 판정한다. */
export function isToolVisible(actor: Actor, tool: ToolDefinition): boolean {
  return (
    hasScope(actor, tool.scope) &&
    tool.gate.some((gate) =>
      roleCouldEver(actor.role, gate.action, gate.resource)
    )
  )
}

export function idOf(data: unknown): string | undefined {
  const id = (data as { id?: unknown } | null)?.id
  return typeof id === 'string' || typeof id === 'number'
    ? String(id)
    : undefined
}
