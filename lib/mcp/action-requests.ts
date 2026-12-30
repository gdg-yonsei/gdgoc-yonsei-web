// MCP로 부른 승인·역할 변경·삭제는 실행하지 않고 요청으로 남긴다. 요청한 사람이 웹에 로그인해 확정해야 실행된다.
// AI 클라이언트가 도구 결과에 심긴 글을 지시로 읽어도, 사람이 화면에서 대상을 보고 누르기 전에는 아무것도 바뀌지 않는다.
import 'server-only'

import { createHash } from 'node:crypto'
import { and, asc, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import { db } from '@/db'
import { mcpActionRequest } from '@/db/schema/mcp-action-request'
import { mcpAuditLog } from '@/db/schema/mcp-audit-log'
import { mcpRole } from '@/lib/mcp/actor'
import { clientNameOf, withAudit } from '@/lib/mcp/audit'
import { canonicalJson } from '@/lib/mcp/canonical-json'
import type {
  ConfirmationAction,
  ConfirmationTarget,
  ToolDefinition,
} from '@/lib/mcp/registry'
import { getAuthEnv } from '@/lib/server/env-core'
import { logger } from '@/lib/server/logger'
import { requireStepUp } from '@/lib/server/second-factor'
import { purposes } from '@/lib/server/second-factor/purpose'
import { isUuid } from '@/lib/server/queries/public/uuid'
import {
  fail,
  fromZodError,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'

const REQUEST_TTL_MS = 60 * 60 * 1000
/** 결정됐거나 만료된 요청을 남겨 두는 기간. 새 요청을 만들 때 이보다 오래된 행을 지운다. */
const REQUEST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
/** 한 사람이 확정을 기다리게 둘 수 있는 요청 수. */
export const MAX_LIVE_ACTION_REQUESTS = 50

export const ACTION_REQUESTS_PATH = '/admin/mcp/requests'
/**
 * 감사 기록의 `tool`에 붙는 표시. `approve_member:request`는 요청만 된 호출이고, 접미사 없는
 * `approve_member`는 실행된 호출이다(웹에서 확정한 실행도 이 이름으로 남는다).
 */
export const REQUEST_AUDIT_SUFFIX = ':request'

const NOT_PENDING =
  'This request does not exist, has expired or was already decided.'
const TARGET_CHANGED =
  'The target changed after this page was opened. Reload the page and check it again.'
/** 대상을 이 시간 안에 AI 도구로 고쳤으면 확정 화면이 알린다. */
const RECENT_EDIT_MS = 24 * 60 * 60 * 1000
/** 확정하기 전에 대상의 이름을 바꿔 다른 것처럼 보이게 할 수 있는 도구. */
const EDIT_TOOLS: Record<ConfirmationAction, string> = {
  approveMember: 'update_member',
  changeMemberRole: 'update_member',
  deleteMember: 'update_member',
  deleteGeneration: 'update_generation',
  deletePart: 'update_part',
  deleteProject: 'update_project',
  deleteSession: 'update_session',
}
const WEB_ONLY = 'Requests are confirmed on the GYMS website.'

export type ConfirmationRequired = {
  status: 'confirmation_required'
  requestId: string
  confirmUrl: string
  expiresAt: string
  message: string
}

export type PendingActionRequest = {
  id: string
  tool: string
  /** 도구가 없어졌으면 null이다. */
  action: ConfirmationAction | null
  clientId: string | null
  clientName: string | null
  createdAt: Date
  expiresAt: Date
  /** 지금 로그인한 사람의 권한으로 다시 확인한 결과. 실패면 확정할 수 없다. */
  target: ServiceResult<ConfirmationTarget>
  /** 확정할 때 함께 보내는, 화면에 보인 대상의 지문. 확정할 수 없는 요청은 null이다. */
  shown: string | null
  /** 최근에 AI 도구로 대상을 고친 적이 있는지. 이름이 요청할 때와 다를 수 있다. */
  editedByTool: boolean
}

/**
 * 화면에 보인 대상의 지문. 확정할 때 다시 읽은 값과 비교한다. 참가자 수는 신청으로 저절로 바뀌므로 빼고,
 * 함께 지워지는 파트·프로젝트 수와 소속 멤버 수는 넣는다.
 */
function targetFingerprint({ counts, ...shown }: ConfirmationTarget): string {
  const compared = { ...shown, ...counts, participants: undefined }
  const entries = Object.entries(compared).sort(([a], [b]) => (a < b ? -1 : 1))
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex')
}

const editKey = (tool: string, targetId: string) => `${tool} ${targetId}`

/** 최근에 AI 도구로 고친 대상들(`editKey`). 대상 자신을 고친 것만 본다(속한 파트나 기수의 이름을 바꾼 것은 아니다). */
async function recentToolEdits(
  targetIds: string[],
  now: Date
): Promise<ReadonlySet<string>> {
  if (targetIds.length === 0) return new Set()
  const edits = await db
    .selectDistinct({ tool: mcpAuditLog.tool, targetId: mcpAuditLog.targetId })
    .from(mcpAuditLog)
    .where(
      and(
        inArray(mcpAuditLog.tool, Object.values(EDIT_TOOLS)),
        inArray(mcpAuditLog.targetId, targetIds),
        eq(mcpAuditLog.outcome, 'ok'),
        gt(mcpAuditLog.createdAt, new Date(now.getTime() - RECENT_EDIT_MS))
      )
    )
  return new Set(edits.map((edit) => editKey(edit.tool, edit.targetId!)))
}

/** 확정 화면에서 요청 하나가 놓이는 자리. `confirmUrl`의 앵커와 같아야 한다. */
export function actionRequestAnchor(requestId: string): string {
  return `request-${requestId}`
}

// 주소는 사이트 설정으로 만든다. 요청 헤더로 만들면 Host를 바꿔 보낸 요청이 다른 사이트의 주소를 받는다.
function confirmUrl(requestId: string): string {
  const origin = new URL(getAuthEnv().BETTER_AUTH_URL).origin
  return `${origin}${ACTION_REQUESTS_PATH}#${actionRequestAnchor(requestId)}`
}

function confirmationRequired(request: {
  id: string
  expiresAt: Date
}): ConfirmationRequired {
  return {
    status: 'confirmation_required',
    requestId: request.id,
    confirmUrl: confirmUrl(request.id),
    expiresAt: request.expiresAt.toISOString(),
    message:
      'Nothing has changed yet. This action runs only after the user confirms it on the GYMS website. Ask the user to open confirmUrl, check the request and confirm it there. Do not report the action as done.',
  }
}

function isLive(userId: string, now: Date) {
  return and(
    eq(mcpActionRequest.userId, userId),
    eq(mcpActionRequest.status, 'pending'),
    gt(mcpActionRequest.expiresAt, now)
  )
}

/**
 * 표시가 있는 도구의 MCP 호출을 요청으로 남긴다. 실행할 때와 같은 확인을 먼저 해서 할 수 없는 일은 바로 거절한다.
 * 같은 사람이 같은 도구를 같은 입력으로 다시 부르면 살아 있는 요청을 그대로 돌려준다.
 */
export async function requestConfirmation(
  actor: Actor,
  tool: ToolDefinition,
  input: unknown,
  now = new Date()
): Promise<ServiceResult<ConfirmationRequired>> {
  if (!tool.confirmation) {
    throw new Error(`${tool.name} does not take confirmation requests`)
  }
  const allowed = await tool.confirmation.check(actor, input)
  if (!allowed.ok) return allowed
  const clientName = await clientNameOf(actor.clientId)

  const request = {
    id: crypto.randomUUID(),
    expiresAt: new Date(now.getTime() + REQUEST_TTL_MS),
  }
  const live = isLive(actor.userId, now)
  const storedInput = canonicalJson(input)
  const same = and(
    live,
    eq(mcpActionRequest.tool, tool.name),
    sql`${mcpActionRequest.input} = ${storedInput}`
  )
  // 같은 요청 찾기, 한도 확인, 저장을 한 batch로 실행한다. 동시에 온 호출이 같은 남은 자리를 쓰지 못한다.
  const [, [existing], created] = await db.batch([
    db
      .delete(mcpActionRequest)
      .where(
        lt(
          mcpActionRequest.createdAt,
          new Date(now.getTime() - REQUEST_RETENTION_MS)
        )
      ),
    db
      .select({
        id: mcpActionRequest.id,
        expiresAt: mcpActionRequest.expiresAt,
      })
      .from(mcpActionRequest)
      .where(same)
      .limit(1),
    // 값은 테이블의 컬럼 순서와 같아야 한다.
    db
      .insert(mcpActionRequest)
      .select(
        sql`select ${request.id}, ${actor.userId}, ${actor.clientId ?? null}, ${clientName},
          ${tool.name}, ${storedInput}, 'pending', ${now.getTime()}, ${request.expiresAt.getTime()}, null
        where not exists (select 1 from ${mcpActionRequest} where ${same})
          and (select count(*) from ${mcpActionRequest} where ${live}) < ${MAX_LIVE_ACTION_REQUESTS}`
      )
      .returning({ id: mcpActionRequest.id }),
  ])
  if (existing) return ok(confirmationRequired(existing))
  if (created.length === 0) {
    return fail(
      'RATE_LIMITED',
      'Too many requests are waiting for confirmation. Ask the user to confirm or reject them on the GYMS website first.'
    )
  }
  return ok(confirmationRequired(request))
}

/** 확정을 기다리는 본인 요청 수. */
export async function countLiveActionRequests(
  userId: string,
  now = new Date()
): Promise<number> {
  return db.$count(mcpActionRequest, isLive(userId, now))
}

/** AI 도구가 남긴 요청은 최고관리자가 확정해도 LEAD 권한으로 확인하고 실행한다. */
function asMcpRole(actor: Actor): Actor {
  return { ...actor, role: mcpRole(actor.role) }
}

function confirmable(tools: ToolDefinition[], name: string) {
  return tools.find((tool) => tool.name === name && tool.confirmation)
}

/**
 * 확정을 기다리는 본인 요청과 그 대상의 현재 값. 저장된 입력은 대상을 찾는 데만 쓰고 그대로 내보내지 않는다.
 * 요청한 뒤 대상이 없어졌거나 권한이 바뀌었으면 `target`이 실패다.
 */
export async function listActionRequests(
  actor: Actor,
  tools: ToolDefinition[],
  now = new Date()
): Promise<PendingActionRequest[]> {
  const rows = await db
    .select()
    .from(mcpActionRequest)
    .where(isLive(actor.userId, now))
    .orderBy(asc(mcpActionRequest.createdAt))

  const runner = asMcpRole(actor)
  const requests: PendingActionRequest[] = []
  for (const row of rows) {
    const tool = confirmable(tools, row.tool)
    const parsed = tool?.input.safeParse(row.input)
    const target: ServiceResult<ConfirmationTarget> =
      tool?.confirmation && parsed?.success
        ? await tool.confirmation.check(runner, parsed.data)
        : fail('VALIDATION', 'This request can no longer be run.')
    requests.push({
      id: row.id,
      tool: row.tool,
      action: tool?.confirmation?.action ?? null,
      clientId: row.clientId,
      clientName: row.clientName,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      target,
      shown: target.ok ? targetFingerprint(target.data) : null,
      editedByTool: false,
    })
  }

  const edits = await recentToolEdits(
    requests.flatMap(({ target }) => (target.ok ? [target.data.id] : [])),
    now
  )
  return requests.map((request) => ({
    ...request,
    editedByTool:
      request.target.ok &&
      request.action !== null &&
      edits.has(editKey(EDIT_TOOLS[request.action], request.target.data.id)),
  }))
}

/** 화면에 보인 대상과 지금 대상이 다른지. 지금 할 수 없는 일은 실행이 이유를 알려 주므로 여기서 막지 않는다. */
async function targetChanged(
  actor: Actor,
  requestId: string,
  shown: string,
  tools: ToolDefinition[],
  now: Date
): Promise<boolean> {
  const [request] = await db
    .select({ tool: mcpActionRequest.tool, input: mcpActionRequest.input })
    .from(mcpActionRequest)
    .where(and(eq(mcpActionRequest.id, requestId), isLive(actor.userId, now)))
  const tool = request && confirmable(tools, request.tool)
  const parsed = tool?.input.safeParse(request?.input)
  if (!tool?.confirmation || !parsed?.success) return false
  const target = await tool.confirmation.check(actor, parsed.data)
  return target.ok && targetFingerprint(target.data) !== shown
}

/**
 * 본인의 살아 있는 요청을 확정하고 원래 도구를 실행한다. `actor`는 지금 DB 역할로 만든 웹 Actor여야 한다.
 * `shown`은 화면에 보인 대상의 지문이다. 그사이 대상이 바뀌었으면 실행하지 않고 요청을 그대로 둔다.
 * 상태를 한 문장으로 바꾼 쪽만 실행하므로 두 번 눌러도 한 번만 실행된다. 실패해도 요청은 다시 쓸 수 없다.
 */
export async function confirmActionRequest(
  actor: Actor,
  requestId: string,
  shown: string,
  tools: ToolDefinition[],
  now = new Date()
): Promise<ServiceResult<unknown>> {
  if (actor.via !== 'web') return fail('FORBIDDEN', WEB_ONLY)
  if (!isUuid(requestId)) return fail('NOT_FOUND', NOT_PENDING)
  const runner = asMcpRole(actor)
  if (await targetChanged(runner, requestId, shown, tools, now)) {
    return fail('CONFLICT', TARGET_CHANGED)
  }
  // 상태를 바꾸기 전에 확인한다. 확인받지 못한 요청은 그대로 남아 다시 확정할 수 있다.
  const confirmed = await requireStepUp(
    actor,
    purposes.confirmMcpRequest(requestId)
  )
  if (!confirmed.ok) return confirmed

  const [request] = await db
    .update(mcpActionRequest)
    .set({ status: 'approved', decidedAt: now })
    .where(and(eq(mcpActionRequest.id, requestId), isLive(actor.userId, now)))
    .returning()
  if (!request) return fail('NOT_FOUND', NOT_PENDING)

  const tool = confirmable(tools, request.tool)
  const parsed = tool?.input.safeParse(request.input)
  return withAudit(
    // 감사 기록에는 요청을 만든 연결을 남긴다. 실행은 스코프 제한이 없는 웹 Actor로 한다.
    { ...runner, clientId: request.clientId ?? undefined },
    {
      tool: request.tool,
      clientName: request.clientName,
      targetId: tool?.targetId,
    },
    request.input,
    async () => {
      if (!tool || !parsed) {
        return fail('VALIDATION', 'This request can no longer be run.')
      }
      if (!parsed.success) return fromZodError(parsed.error)
      try {
        return await tool.run(runner, parsed.data)
      } catch (error) {
        logger.error('mcp.confirm', error, {
          tool: tool.name,
          userId: actor.userId,
        })
        return fail('INTERNAL', 'Unexpected server error.')
      }
    }
  )
}

/** 본인의 요청을 거절한다. 아무것도 실행하지 않는다. */
export async function rejectActionRequest(
  actor: Actor,
  requestId: string,
  now = new Date()
): Promise<ServiceResult<{ id: string }>> {
  if (actor.via !== 'web') return fail('FORBIDDEN', WEB_ONLY)
  if (!isUuid(requestId)) return fail('NOT_FOUND', NOT_PENDING)

  const [request] = await db
    .update(mcpActionRequest)
    .set({ status: 'rejected', decidedAt: now })
    .where(
      and(
        eq(mcpActionRequest.id, requestId),
        eq(mcpActionRequest.userId, actor.userId),
        eq(mcpActionRequest.status, 'pending')
      )
    )
    .returning({ id: mcpActionRequest.id })
  return request ? ok(request) : fail('NOT_FOUND', NOT_PENDING)
}
