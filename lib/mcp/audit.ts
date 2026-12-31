// 비밀값·연락처·URL 쿼리는 가리고 긴 입력은 자른다(문자열, 목록, 전체 크기). 1년 지난 감사 기록은 시간마다 정리한다.
import 'server-only'

import { eq, lt } from 'drizzle-orm'
import { after } from 'next/server'
import { db } from '@/db'
import { mcpAuditLog } from '@/db/schema/mcp-audit-log'
import { oauthClient } from '@/db/schema/oauth'
import { logger } from '@/lib/server/logger'
import type { Actor, ServiceResult } from '@/lib/server/services/admin/types'
import { mcpRole } from '@/lib/mcp/actor'

const MAX_STRING = 2048
/** 배열 항목과 객체 키는 앞에서부터 이만큼만 남긴다. */
const MAX_ITEMS = 50
const MAX_DEPTH = 8
/** 한 행에 남기는 입력 전체의 글자 수. 넘는 부분은 남기지 않는다. */
const MAX_TOTAL = 16 * 1024
const MAX_KEY = 64
const MAX_TARGET_ID = 128
const SECRET_KEY = /token|secret|password|authorization|signature/i
/** 연락처는 감사 목적에 필요 없고 기록이 오래 남으므로 값을 남기지 않는다. */
const PII_KEY = /^(email|telephone|studentId)$/
/** 실패한 호출도 대상을 알 수 있게 입력에서 찾는 ID 키. */
const TARGET_KEYS = [
  'sessionId',
  'projectId',
  'partId',
  'generationId',
  'memberId',
  'userId',
  'objectKey',
] as const
const RETENTION_MS = 365 * 24 * 60 * 60 * 1000
const PRUNE_INTERVAL_MS = 60 * 60 * 1000

const URL_IN_TEXT = /https?:\/\/[^\s"'<>()]+/gi

function stripQuery(value: string): string {
  try {
    const url = new URL(value)
    return `${url.origin}${url.pathname}`
  } catch {
    return value
  }
}

// 서명 URL의 쿼리 비밀값은 긴 텍스트 안에서도 제거한다. origin·path와 뒤 문장부호는 남긴다.
function withoutQuery(value: string): string {
  return value.replace(URL_IN_TEXT, (match) => {
    let end = match.length
    while (end > 0 && '.,;:!?'.includes(match[end - 1]!)) end -= 1
    return stripQuery(match.slice(0, end)) + match.slice(end)
  })
}

// jsonb와 text 컬럼은 NUL을, jsonb는 짝 없는 서로게이트를 거절한다. 자르다 갈라진 이모지도 여기서 고친다.
function storable(value: string, max: number): string {
  return value.slice(0, max).toWellFormed().replaceAll('\u0000', '')
}

type Budget = { left: number }

function sanitize(
  value: unknown,
  key: string,
  budget: Budget,
  depth: number
): unknown {
  if (SECRET_KEY.test(key) || PII_KEY.test(key)) return '[redacted]'
  if (typeof value === 'string') {
    // 정규식보다 먼저 자른다. 입력 길이에 상한이 없어도 처리 시간이 늘지 않는다.
    const max = Math.min(MAX_STRING, budget.left)
    const cleaned = withoutQuery(storable(value, max))
    budget.left -= cleaned.length
    return value.length > max ? `${cleaned}…[truncated]` : cleaned
  }
  if (value === null || typeof value !== 'object') {
    budget.left -= 8
    return value ?? null
  }
  if (depth >= MAX_DEPTH) return '…[nested]'

  if (Array.isArray(value)) {
    const items: unknown[] = []
    for (const item of value) {
      if (items.length >= MAX_ITEMS || budget.left <= 0) break
      items.push(sanitize(item, '', budget, depth + 1))
    }
    if (items.length < value.length) {
      items.push(`…[${value.length - items.length} more items]`)
    }
    return items
  }

  const entries: Array<[string, unknown]> = []
  let skipped = 0
  for (const entryKey in value) {
    if (!Object.hasOwn(value, entryKey)) continue
    if (entries.length >= MAX_ITEMS || budget.left <= 0) {
      skipped += 1
      continue
    }
    budget.left -= Math.min(entryKey.length, MAX_KEY)
    entries.push([
      storable(entryKey, MAX_KEY),
      sanitize(
        (value as Record<string, unknown>)[entryKey],
        entryKey,
        budget,
        depth + 1
      ),
    ])
  }
  if (skipped > 0) entries.push(['…', `[${skipped} more keys]`])
  return Object.fromEntries(entries)
}

/** 감사 로그에 넣을 입력: 비밀성 키는 가리고, 긴 문자열·목록은 자르고, 전체 크기를 제한한다. */
export function sanitizeAuditInput(value: unknown, key = ''): unknown {
  return sanitize(value, key, { left: MAX_TOTAL }, 0)
}

function targetFromInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const record = input as Record<string, unknown>
  for (const key of TARGET_KEYS) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      return storable(String(value), MAX_TARGET_ID)
    }
  }
  return undefined
}

/** 클라이언트가 등록할 때 알려 준 이름. 확인된 값이 아니다. */
export async function clientNameOf(clientId: string | undefined) {
  if (!clientId) return null
  const client = await db.query.oauthClient.findFirst({
    where: eq(oauthClient.clientId, clientId),
    columns: { name: true },
  })
  return client?.name ?? null
}

let lastPrunedAt = 0

/** 1년 지난 감사 기록을 지운다. 프로세스마다 한 시간에 한 번만 실제로 지운다. */
export async function pruneAuditLog(now = Date.now()) {
  if (now - lastPrunedAt < PRUNE_INTERVAL_MS) return
  lastPrunedAt = now
  await db
    .delete(mcpAuditLog)
    .where(lt(mcpAuditLog.createdAt, new Date(now - RETENTION_MS)))
}

// MCP는 도구를 실행하기 전에 스트림으로 답하기도 한다. 그 뒤에 클라이언트가 연결을 끊으면 Workers는 남은 일을 버려,
// 저장은 됐는데 기록이 없을 수 있다. `after`에 맡긴 일은 끝까지 한다(30초까지).
export function withAudit(...args: Parameters<typeof runAndRecord>) {
  const recorded = runAndRecord(...args)
  after(recorded)
  return recorded
}

// 실패한 도구 호출도 감사 기록한다. 기록 실패가 도구 결과를 바꾸지는 않는다.
async function runAndRecord(
  actor: Actor,
  meta: {
    tool: string
    clientName?: string | null
    targetId?: ((data: unknown) => string | undefined) | undefined
  },
  input: unknown,
  run: () => Promise<ServiceResult<unknown>>
): Promise<ServiceResult<unknown>> {
  const started = Date.now()
  const result = await run()

  try {
    const row = {
      userId: actor.userId,
      role: mcpRole(actor.role),
      clientId: actor.clientId ?? null,
      clientName: meta.clientName ?? (await clientNameOf(actor.clientId)),
      tool: meta.tool,
      input: sanitizeAuditInput(input ?? {}),
      outcome: result.ok ? ('ok' as const) : ('error' as const),
      errorCode: result.ok ? null : result.code,
      targetId:
        (result.ok ? meta.targetId?.(result.data) : undefined) ??
        targetFromInput(input) ??
        null,
      durationMs: Date.now() - started,
    }
    try {
      await db.insert(mcpAuditLog).values(row)
    } catch (error) {
      // 입력을 저장할 수 없어도 호출 사실은 남긴다. 입력으로 자기 기록을 지울 수 없게 한다.
      logger.error('mcp.audit', error, {
        tool: meta.tool,
        userId: actor.userId,
      })
      await db
        .insert(mcpAuditLog)
        .values({ ...row, input: { unrecorded: true } })
    }
    await pruneAuditLog()
  } catch (error) {
    logger.error('mcp.audit', error, {
      tool: meta.tool,
      userId: actor.userId,
    })
  }

  return result
}
