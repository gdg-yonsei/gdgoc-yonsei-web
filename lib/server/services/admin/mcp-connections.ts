// 연결 해제는 동의·토큰을 폐기한다. 유효 JWT도 MCP가 요청마다 동의를 확인해 즉시 거절한다.
// 감사 로그는 본인 기록만 공개하며 LEAD는 모든 사용자의 기록을 볼 수 있다.
import 'server-only'

import { and, desc, eq, isNull, max, sql } from 'drizzle-orm'
import { db } from '@/db'
import { guard, inList, isGuardFailure, runBatch } from '@/db/batch'
import { mcpActionRequest } from '@/db/schema/mcp-action-request'
import { mcpAuditLog } from '@/db/schema/mcp-audit-log'
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
} from '@/db/schema/oauth'
import { verification } from '@/db/schema/verification-tokens'
import { users } from '@/db/schema/users'
import {
  metadataDocumentHost,
  redirectDestination,
  type RedirectDestination,
} from '@/lib/mcp/consent'
import { authorize } from '@/lib/server/services/admin/authorize'
import { withDbErrors } from '@/lib/server/services/admin/db-errors'
import {
  fail,
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import { isLeadOrAbove } from '@/lib/server/permission/policy'

export const AUDIT_LOG_PAGE_SIZE = 50

// @better-auth/oauth-provider가 인가 코드를 verification에 JSON.stringify로 저장할 때 들어가는 표시.
const AUTHORIZATION_CODE_MARK = '"type":"authorization_code"'

export type McpConnection = {
  clientId: string
  name: string | null
  uri: string | null
  /** 등록된 redirect URI가 코드를 넘기는 곳. 이름·uri와 달리 클라이언트를 실제로 구분한다. */
  destinations: RedirectDestination[]
  /** CIMD 클라이언트의 client_id 호스트. DCR 클라이언트는 null이다. */
  metadataHost: string | null
  scopes: string[]
  connectedAt: Date
  /** 마지막으로 토큰을 받았거나 쓰기 도구를 호출한 시각. */
  lastUsedAt: Date | null
}

export type McpAuditEntry = {
  id: string
  createdAt: Date
  tool: string
  outcome: 'ok' | 'error'
  errorCode: string | null
  targetId: string | null
  clientId: string | null
  clientName: string | null
  /** 모든 사용자 기록을 볼 때만 채운다. */
  userName: string | null
}

function latest(a: Date | null | undefined, b: Date | null | undefined) {
  if (!a) return b ?? null
  if (!b) return a
  return a > b ? a : b
}

function uniqueDestinations(redirectUris: string[]): RedirectDestination[] {
  const destinations = new Map<string, RedirectDestination>()
  for (const uri of redirectUris) {
    const destination = redirectDestination(uri)
    if (destination) {
      destinations.set(
        `${destination.kind} ${destination.address}`,
        destination
      )
    }
  }
  return [...destinations.values()]
}

/** 로그인한 사용자가 연결한 MCP 클라이언트 목록(최근에 동의한 순). */
export async function listMcpConnections(
  actor: Actor
): Promise<ServiceResult<McpConnection[]>> {
  const authorization = authorize(actor, 'get', 'profilePage')
  if (!authorization.ok) return authorization

  return withDbErrors(
    'admin.mcp-connections.list',
    async () => {
      const consents = await db
        .select({
          clientId: oauthConsent.clientId,
          scopes: oauthConsent.scopes,
          createdAt: oauthConsent.createdAt,
          name: oauthClient.name,
          uri: oauthClient.uri,
          redirectUris: oauthClient.redirectUris,
        })
        .from(oauthConsent)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
        .where(eq(oauthConsent.userId, actor.userId))
        .orderBy(desc(oauthConsent.updatedAt))

      if (consents.length === 0) return ok([])

      const clientIds = consents.map((consent) => consent.clientId)
      const [tokenActivity, auditActivity] = await Promise.all([
        db
          .select({
            clientId: oauthRefreshToken.clientId,
            at: max(oauthRefreshToken.createdAt),
          })
          .from(oauthRefreshToken)
          .where(
            and(
              eq(oauthRefreshToken.userId, actor.userId),
              inList(oauthRefreshToken.clientId, clientIds)
            )
          )
          .groupBy(oauthRefreshToken.clientId),
        db
          .select({
            clientId: mcpAuditLog.clientId,
            at: max(mcpAuditLog.createdAt),
          })
          .from(mcpAuditLog)
          .where(
            and(
              eq(mcpAuditLog.userId, actor.userId),
              inList(mcpAuditLog.clientId, clientIds)
            )
          )
          .groupBy(mcpAuditLog.clientId),
      ])
      const lastToken = new Map(
        tokenActivity.map((row) => [row.clientId, row.at])
      )
      const lastAudit = new Map(
        auditActivity.map((row) => [row.clientId, row.at])
      )

      return ok(
        consents.map((consent) => ({
          clientId: consent.clientId,
          name: consent.name,
          uri: consent.uri,
          destinations: uniqueDestinations(consent.redirectUris),
          metadataHost: metadataDocumentHost(consent.clientId),
          scopes: consent.scopes,
          connectedAt: consent.createdAt,
          lastUsedAt: latest(
            lastToken.get(consent.clientId),
            lastAudit.get(consent.clientId)
          ),
        }))
      )
    },
    { userId: actor.userId },
    'Could not load MCP connections'
  )
}

// 본인 연결의 동의·미폐기 토큰·미교환 인가 코드를 폐기한다. 다른 사용자 연결은 건드리지 않는다.
export async function revokeMcpConnection(
  actor: Actor,
  clientId: string
): Promise<ServiceResult<{ clientId: string }>> {
  const authorization = authorize(actor, 'get', 'profilePage')
  if (!authorization.ok) return authorization
  if (!clientId.trim()) return fail('VALIDATION', 'clientId is required')

  return withDbErrors(
    'admin.mcp-connections.revoke',
    async () => {
      const ownConsent = and(
        eq(oauthConsent.userId, actor.userId),
        eq(oauthConsent.clientId, clientId)
      )
      const now = new Date()
      try {
        await runBatch([
          guard(
            sql`exists (select 1 from ${oauthConsent} where ${ownConsent})`
          ),
          db.delete(oauthConsent).where(ownConsent),
          // 인가 코드는 verification의 JSON 문자열이다. 값에는 요청자가 정한 state 등이 그대로 들어 있어
          // 크기를 알 수 없으므로 읽어 오지 않고 DB 안에서 문자열로 고른다. JSON 문자열 안의 따옴표는
          // 이스케이프되므로 state에 같은 글자를 넣어도 다른 사용자의 코드와 일치하지 않는다.
          db
            .delete(verification)
            .where(
              and(
                sql`instr(${verification.value}, ${AUTHORIZATION_CODE_MARK}) > 0`,
                sql`instr(${verification.value}, ${`"userId":${JSON.stringify(actor.userId)}`}) > 0`,
                sql`instr(${verification.value}, ${`"client_id":${JSON.stringify(clientId)}`}) > 0`
              )
            ),
          db
            .update(oauthRefreshToken)
            .set({ revoked: now })
            .where(
              and(
                eq(oauthRefreshToken.userId, actor.userId),
                eq(oauthRefreshToken.clientId, clientId),
                isNull(oauthRefreshToken.revoked)
              )
            ),
          db
            .update(oauthAccessToken)
            .set({ revoked: now })
            .where(
              and(
                eq(oauthAccessToken.userId, actor.userId),
                eq(oauthAccessToken.clientId, clientId),
                isNull(oauthAccessToken.revoked)
              )
            ),
          // 앱은 발급받은 client_id를 기억했다가 다시 연결한다. 쓰이지 않는 등록의 정리(client-registry.ts)가
          // 끊은 때부터 30일을 세도록 DCR 등록의 updatedAt을 지금으로 바꾼다. CIMD는 라이브러리가
          // 문서를 확인한 시각으로 쓰는 열이라 두고, 다른 사람의 동의가 남은 클라이언트는 정리 대상이 아니다.
          db
            .update(oauthClient)
            .set({ updatedAt: now })
            .where(
              and(
                eq(oauthClient.clientId, clientId),
                isNull(oauthClient.clientDiscoveryId)
              )
            ),
          // 끊은 연결이 남긴 요청은 확정할 수 없게 한다.
          db
            .update(mcpActionRequest)
            .set({ status: 'rejected', decidedAt: now })
            .where(
              and(
                eq(mcpActionRequest.userId, actor.userId),
                eq(mcpActionRequest.clientId, clientId),
                eq(mcpActionRequest.status, 'pending')
              )
            ),
        ])
      } catch (error) {
        if (!isGuardFailure(error)) throw error
        return fail('NOT_FOUND', 'This MCP connection no longer exists.')
      }
      return ok({ clientId })
    },
    { userId: actor.userId, clientId },
    'Could not disconnect the MCP client'
  )
}

// 감사 로그 전체 사용자 조회는 LEAD 전용이다. 다른 역할의 allUsers 요청은 403이다.
export async function listMcpAuditLog(
  actor: Actor,
  options: { allUsers?: boolean } = {}
): Promise<ServiceResult<McpAuditEntry[]>> {
  const authorization = authorize(actor, 'get', 'profilePage')
  if (!authorization.ok) return authorization
  if (options.allUsers && !isLeadOrAbove(actor.role)) {
    return fail('FORBIDDEN', 'Only LEAD can view every MCP audit entry.')
  }

  return withDbErrors(
    'admin.mcp-connections.audit',
    async () => {
      const rows = await db
        .select({
          id: mcpAuditLog.id,
          createdAt: mcpAuditLog.createdAt,
          tool: mcpAuditLog.tool,
          outcome: mcpAuditLog.outcome,
          errorCode: mcpAuditLog.errorCode,
          targetId: mcpAuditLog.targetId,
          clientId: mcpAuditLog.clientId,
          clientName: mcpAuditLog.clientName,
          userName: users.name,
        })
        .from(mcpAuditLog)
        .leftJoin(users, eq(users.id, mcpAuditLog.userId))
        .where(
          options.allUsers ? undefined : eq(mcpAuditLog.userId, actor.userId)
        )
        .orderBy(desc(mcpAuditLog.createdAt))
        .limit(AUDIT_LOG_PAGE_SIZE)

      return ok(
        rows.map((row) => ({
          ...row,
          userName: options.allUsers ? row.userName : null,
        }))
      )
    },
    { userId: actor.userId, allUsers: Boolean(options.allUsers) },
    'Could not load the MCP audit log'
  )
}
