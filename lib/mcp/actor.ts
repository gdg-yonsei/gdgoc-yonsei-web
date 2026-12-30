import 'server-only'

import { and, eq } from 'drizzle-orm'
import { db } from '@/db'
import { oauthConsent } from '@/db/schema/oauth'
import type { Role, StoredRole } from '@/db/schema/users'
import { readUserRole } from '@/lib/server/fetcher/admin/read-user-role'
import {
  SCOPES,
  type Actor,
  type Scope,
} from '@/lib/server/services/admin/types'

export type AccessTokenClaims = Record<string, unknown>

/** MCP 토큰은 2차 인증을 할 수 없다. 그래서 최고관리자도 MCP에서는 LEAD다. */
export function mcpRole(role: Role): StoredRole {
  return role === 'SUPER_ADMIN' ? 'LEAD' : role
}

async function findConsent(userId: string, clientId: string) {
  const [consent] = await db
    .select({
      scopes: oauthConsent.scopes,
      createdAt: oauthConsent.createdAt,
    })
    .from(oauthConsent)
    .where(
      and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId))
    )
    .limit(1)
  return consent ?? null
}

// 매 요청 DB 역할·동의를 확인해 강등·삭제·연결 해제를 미만료 JWT에도 반영한다.
// 사용자 없음·UNVERIFIED·동의 없음은 null(401)이다.
// - 스코프는 토큰과 현재 동의의 교집합이다. 권한을 줄여 다시 동의해도 예전 토큰·refresh 토큰에는
//   넓은 스코프가 남기 때문이다(다시 동의하면 행의 scopes만 바뀌고 createdAt은 그대로다).
// - 동의보다 먼저 발급된 토큰은 거절한다. 연결을 끊으면 동의 행이 지워지고 다시 연결하면 새 행이
//   생기므로, 끊기 전에 발급된 JWT가 다시 살아나지 않는다. 동의 시각과 iat는 모두 초 단위다.
export async function actorFromClaims(
  claims: AccessTokenClaims
): Promise<Actor | null> {
  const userId = typeof claims.sub === 'string' ? claims.sub : null
  if (!userId) return null

  const role = mcpRole(await readUserRole(userId))
  if (role === 'UNVERIFIED') return null

  const granted =
    typeof claims.scope === 'string' ? claims.scope.split(' ') : []
  const clientId =
    typeof claims.azp === 'string'
      ? claims.azp
      : typeof claims.client_id === 'string'
        ? claims.client_id
        : undefined

  const consent = clientId ? await findConsent(userId, clientId) : null
  if (!clientId || !consent) return null

  const consentedAt = Math.floor(consent.createdAt.getTime() / 1000)
  if (typeof claims.iat !== 'number' || claims.iat < consentedAt) return null

  return {
    userId,
    role,
    scopes: SCOPES.filter(
      (scope): scope is Scope =>
        granted.includes(scope) && consent.scopes.includes(scope)
    ),
    via: 'mcp',
    clientId,
  }
}
