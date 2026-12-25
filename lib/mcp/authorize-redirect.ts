// 누구나 클라이언트를 등록할 수 있고, 라이브러리는 잘못된 인가 요청(없는 scope, PKCE 누락, prompt=none 등)의 오류를
// 로그인·동의 없이 그 클라이언트의 redirect_uri로 302한다(RFC 6749 §4.1.2.1). 그대로 두면 이 사이트의 주소로 된
// 링크가 등록자가 정한 곳으로 넘어간다. 그래서 /oauth2/authorize는 요청한 사람이 그 클라이언트를 승인한 적이
// 있을 때만 사이트 밖으로 보내고, 아니면 이 사이트의 오류 화면을 보인다(`auth.ts`의 after 훅).
// 루프백과 커스텀 스킴도 같은 규칙이다. 등록자가 정한 경로·쿼리로 이 기기의 서비스를 부르거나 앱을 여는 데 쓰일 수
// 있고, 주소 종류를 가려 예외를 두면 가르는 코드가 우회 지점이 된다. 승인한 클라이언트는 지금처럼 오류를 돌려받는다.
import 'server-only'

import { and, eq, sql } from 'drizzle-orm'
import { isAPIError } from 'better-auth/api'
import { db } from '@/db'
import { oauthClient, oauthConsent } from '@/db/schema/oauth'

export type PendingRedirect = {
  url: string
  /** `fetch`로 부른 요청에는 302 대신 `{ redirect, url }` 본문을 준다. */
  json: boolean
}

/** 인가 엔드포인트의 결과가 브라우저를 보내려는 주소. 이동이 아니면 null이다. */
export function pendingRedirect(
  returned: unknown,
  responseHeaders: Headers | undefined
): PendingRedirect | null {
  if (isAPIError(returned)) {
    const url = returned.statusCode === 302 && responseHeaders?.get('location')
    return url ? { url, json: false } : null
  }
  const body = returned as { redirect?: unknown; url?: unknown } | null
  return body?.redirect === true && typeof body.url === 'string'
    ? { url: body.url, json: true }
    : null
}

/** 로그인·동의 화면과 이 사이트의 오류 화면은 같은 origin이다. 읽을 수 없는 주소는 밖으로 본다. */
export function leavesSite(url: string, siteOrigin: string): boolean {
  try {
    return new URL(url, siteOrigin).origin !== siteOrigin
  } catch {
    return true
  }
}

/** 이 사용자가 승인했거나, 운영자가 동의 없이 쓰도록 넣은 클라이언트인지. */
export async function hasApprovedClient(
  userId: string,
  clientId: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: oauthClient.id })
    .from(oauthClient)
    .where(
      and(
        eq(oauthClient.clientId, clientId),
        sql`(${oauthClient.skipConsent} is true or exists (
          select 1 from ${oauthConsent}
          where ${oauthConsent.clientId} = ${oauthClient.clientId}
            and ${oauthConsent.userId} = ${userId}
        ))`
      )
    )
    .limit(1)
  return row !== undefined
}

/** 막은 이동이 전하려던 오류를 이 사이트의 오류 화면 주소로 옮긴다. 화면이 값을 이스케이프한다. */
export function ownErrorPage(errorPage: string, blockedUrl: string): string {
  let carried = new URLSearchParams()
  try {
    const url = new URL(blockedUrl)
    carried = url.searchParams.has('error')
      ? url.searchParams
      : new URLSearchParams(url.hash.slice(1))
  } catch {
    // 주소를 읽을 수 없으면 일반 오류로 보인다.
  }
  const params = new URLSearchParams({
    error: carried.get('error') ?? 'invalid_request',
    error_description:
      carried.get('error_description') ??
      'The request could not be completed for this client.',
  })
  return `${errorPage}?${params.toString()}`
}
