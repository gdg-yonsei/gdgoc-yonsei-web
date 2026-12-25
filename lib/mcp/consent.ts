import 'server-only'

import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/db'
import {
  oauthAccessToken,
  oauthConsent,
  oauthRefreshToken,
} from '@/db/schema/oauth'
import type { ResourceType } from '@/lib/server/permission/policy'
import { roleCouldEver } from '@/lib/server/services/admin/authorize'
import type { Role, Scope } from '@/lib/server/services/admin/types'
import { LOOPBACK_HOSTS } from '@/lib/mcp/registration'

const WRITABLE: ResourceType[] = [
  'members',
  'projects',
  'sessions',
  'parts',
  'generations',
]
const DELETABLE: ResourceType[] = [
  'sessions',
  'projects',
  'parts',
  'generations',
]

// 역할에 실제 권한이 생기는 스코프만 고른다. 본인 계정 삭제는 MCP로 열지 않아 admin 판단에서 뺀다.
export function selectableScopesFor(role: Role): Scope[] {
  const scopes: Scope[] = []
  if (roleCouldEver(role, 'get', 'adminPage')) scopes.push('gyms:read')
  if (
    WRITABLE.some(
      (resource) =>
        roleCouldEver(role, 'post', resource) ||
        roleCouldEver(role, 'put', resource)
    )
  ) {
    scopes.push('gyms:write')
  }
  if (
    roleCouldEver(role, 'put', 'membersRole') ||
    DELETABLE.some((resource) => roleCouldEver(role, 'delete', resource))
  ) {
    scopes.push('gyms:admin')
  }
  return scopes
}

/** MCP 연결이 가능한 역할인지. 가입 승인 전(UNVERIFIED) 사용자만 연결할 수 없다. */
export function canConnectMcp(role: Role): boolean {
  return role !== 'UNVERIFIED'
}

export function oauthQueryString(
  params: Record<string, string | string[] | undefined>
): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) query.append(key, item)
    }
  }
  return query.toString()
}

// client_id·sig가 있으면 authorize로 복귀한다. authorize가 클라이언트·redirect URI를 다시 검증한다.
// oauth_query 서명 검증은 oauth2/consent가 맡아 위조된 쿼리를 거절한다.
export function postLoginPath(query: string): string {
  const params = new URLSearchParams(query)
  return params.has('client_id') && params.has('sig')
    ? `/api/auth/oauth2/authorize?${query}`
    : '/admin'
}

export type RedirectDestination = {
  /** website: https 사이트, device: 이 기기의 루프백 포트, app: 커스텀 스킴을 처리하는 앱. */
  kind: 'website' | 'device' | 'app'
  address: string
}

// 동의 화면에 보일 코드 수신처. 서명된 이번 요청의 redirect_uri로 만들며 스킴을 함께 보인다.
// 호스트만 보이면 web+evil://claude.ai/cb 같은 커스텀 스킴 주소가 claude.ai 웹사이트로 읽힌다.
export function redirectDestination(
  redirectUri: string | undefined
): RedirectDestination | null {
  if (!redirectUri) return null
  let url: URL
  try {
    url = new URL(redirectUri)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { kind: 'app', address: url.protocol }
  }
  return {
    kind: LOOPBACK_HOSTS.has(url.hostname) ? 'device' : 'website',
    address: url.origin,
  }
}

/** CIMD 클라이언트의 client_id(https URL) 호스트. 서버가 이 주소에서 메타데이터를 직접 받았다. DCR 클라이언트는 null이다. */
export function metadataDocumentHost(clientId: string): string | null {
  try {
    const url = new URL(clientId)
    return url.protocol === 'https:' ? url.host : null
  } catch {
    return null
  }
}

const MAX_DISPLAY_NAME_LENGTH = 80

/** 남이 정한 이름을 확인 화면에 넣기 전에 제어·서식(방향 전환, 폭 없는) 문자를 빼고 길이를 줄인다. */
export function displayName(
  name: string | null | undefined,
  maxLength = MAX_DISPLAY_NAME_LENGTH
): string | null {
  const cleaned = (name ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return null
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, maxLength)}…`
    : cleaned
}

// 인가 코드를 실제로 받는 쪽. https는 origin, 루프백은 포트와 무관하게 이 기기의 앱,
// 커스텀 스킴은 그 스킴을 처리하는 앱이다(호스트 부분은 등록자가 마음대로 쓴 글자다).
export function redirectTarget(redirectUri: string): string {
  try {
    const url = new URL(redirectUri)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return url.protocol
    }
    return LOOPBACK_HOSTS.has(url.hostname) ? 'loopback' : url.origin
  } catch {
    return redirectUri
  }
}

// 동의 행에는 redirect 대상이 없어 한 번 받은 동의가 클라이언트의 모든 redirect URI에 쓰인다.
// 대상이 하나뿐이면 동의는 그 대상에 묶여 있고, 여럿이면 매번 동의 화면에서 실제 대상을 보여야 한다.
export function hasSeveralRedirectTargets(redirectUris: string[]): boolean {
  return new Set(redirectUris.map(redirectTarget)).size > 1
}

/** `prompt`에 consent를 넣는다. 조용히 넘어가라는 none은 뺀다. */
export function withConsentPrompt(prompt: unknown): string {
  const tokens = typeof prompt === 'string' ? prompt.split(' ') : []
  return [
    ...tokens.filter(
      (token) => token && token !== 'none' && token !== 'consent'
    ),
    'consent',
  ].join(' ')
}

// CIMD 클라이언트는 문서를 고쳐 redirect URI를 바꿀 수 있다. 대상이 달라지면 이전 대상을 보고 한
// 동의가 새 대상에 쓰이지 않게 그 클라이언트의 동의를 지우고 토큰을 폐기한다(사용자는 다시 동의한다).
export async function revokeGrantsOnRedirectChange(
  clientId: string,
  previousRedirectUris: string[],
  redirectUris: string[]
): Promise<void> {
  const previous = new Set(previousRedirectUris.map(redirectTarget))
  const current = new Set(redirectUris.map(redirectTarget))
  if (
    previous.size === current.size &&
    [...current].every((target) => previous.has(target))
  ) {
    return
  }

  const now = new Date()
  await db.transaction(async (tx) => {
    await tx.delete(oauthConsent).where(eq(oauthConsent.clientId, clientId))
    await tx
      .update(oauthRefreshToken)
      .set({ revoked: now })
      .where(
        and(
          eq(oauthRefreshToken.clientId, clientId),
          isNull(oauthRefreshToken.revoked)
        )
      )
    await tx
      .update(oauthAccessToken)
      .set({ revoked: now })
      .where(
        and(
          eq(oauthAccessToken.clientId, clientId),
          isNull(oauthAccessToken.revoked)
        )
      )
  })
}
