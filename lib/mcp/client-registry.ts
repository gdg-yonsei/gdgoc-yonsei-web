// 누구나 /oauth2/register(DCR)로 oauth_client 행을 만들 수 있다. 아무도 승인하지 않은 등록을 정리하고 개수를 묶는다.
// "쓰이지 않는 등록"은 동의가 없고 살아 있는 토큰도 없는 클라이언트다. 폐기됐거나 만료된 토큰 행은 쓰임으로 보지 않는다.
import 'server-only'

import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  sql,
} from 'drizzle-orm'
import { db } from '@/db'
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
} from '@/db/schema/oauth'
import { createRateLimiter } from '@/lib/server/rate-limit'

/** 승인 없이 이만큼 지난 등록은 지운다. 연결을 끊은 클라이언트는 끊은 때부터 센다. */
const UNUSED_CLIENT_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** 승인되지 않은 DCR 등록의 상한. */
export const MAX_UNAPPROVED_DCR_CLIENTS = 1000
/**
 * 한 주소가 한 시간에 등록할 수 있는 수. 한 시간이 안 된 등록은 지우지 않으므로, 한 주소가 상한을 채워 새 연결을
 * 막지 못하게 한다. 학교처럼 여럿이 주소 하나를 쓰는 곳을 생각해 이보다 낮추지 않는다. 주소를 많이 가진 쪽은
 * 여전히 채울 수 있지만, 막히는 것은 새 DCR 등록뿐이고 승인된 연결은 그대로 쓴다.
 */
export const REGISTRATIONS_PER_ADDRESS = 50
/** 방금 등록한 클라이언트는 로그인·동의를 하는 중일 수 있어, 자리를 만들 때도 지우지 않는다. */
const EVICTION_GRACE_MS = 60 * 60 * 1000
/** 상한에 못 미칠 때 개수를 다시 세는 간격. 그 사이의 등록은 기억한 개수에 더하기만 한다. */
const RECOUNT_INTERVAL_MS = 60_000
/** 자리를 만들 수 없을 때 DB를 다시 보지 않고 거절하는 시간. */
const REFUSAL_MS = 60_000

/**
 * 마지막으로 쓰인 때. DCR 클라이언트의 `updatedAt`은 등록한 때이고, 연결을 끊으면 그때로 바뀐다
 * (`revokeMcpConnection`). CIMD 클라이언트는 라이브러리가 문서를 확인할 때마다 바꾼다.
 */
const lastActivity = sql`coalesce(${oauthClient.updatedAt}, ${oauthClient.createdAt})`

function inactiveSince(cutoff: Date) {
  return or(
    lt(oauthClient.updatedAt, cutoff),
    and(isNull(oauthClient.updatedAt), lt(oauthClient.createdAt, cutoff))
  )
}

function unused(now: Date) {
  return and(
    // 동의 없이 쓰도록 운영자가 직접 넣은 클라이언트는 동의 행이 생기지 않는다.
    sql`${oauthClient.skipConsent} is not true`,
    notExists(
      db
        .select({ id: oauthConsent.id })
        .from(oauthConsent)
        .where(eq(oauthConsent.clientId, oauthClient.clientId))
    ),
    notExists(
      db
        .select({ id: oauthRefreshToken.id })
        .from(oauthRefreshToken)
        .where(
          and(
            eq(oauthRefreshToken.clientId, oauthClient.clientId),
            isNull(oauthRefreshToken.revoked),
            gt(oauthRefreshToken.expiresAt, now)
          )
        )
    ),
    notExists(
      db
        .select({ id: oauthAccessToken.id })
        .from(oauthAccessToken)
        .where(
          and(
            eq(oauthAccessToken.clientId, oauthClient.clientId),
            isNull(oauthAccessToken.revoked),
            gt(oauthAccessToken.expiresAt, now)
          )
        )
    )
  )
}

/**
 * 쓰이지 않은 채 30일이 지난 클라이언트를 지우고 지운 수를 돌려준다. 남아 있던 폐기·만료 토큰 행은 FK로 함께 지워진다.
 * 지워진 `client_id`를 저장해 둔 앱은 인가 화면에서 오류만 보게 되므로, 사용자가 앱에서 연결을 지우고 다시 추가해야 한다.
 */
export async function pruneUnusedOauthClients(now: Date): Promise<number> {
  const removed = await db
    .delete(oauthClient)
    .where(
      and(
        unused(now),
        inactiveSince(new Date(now.getTime() - UNUSED_CLIENT_TTL_MS))
      )
    )
    .returning({ id: oauthClient.id })
  return removed.length
}

function unapprovedDcr(now: Date) {
  return and(isNull(oauthClient.clientDiscoveryId), unused(now))
}

async function evictOldest(count: number, now: Date): Promise<number> {
  const oldest = db
    .select({ id: oauthClient.id })
    .from(oauthClient)
    .where(
      and(
        unapprovedDcr(now),
        inactiveSince(new Date(now.getTime() - EVICTION_GRACE_MS))
      )
    )
    .orderBy(asc(lastActivity))
    .limit(count)
  const removed = await db
    .delete(oauthClient)
    .where(inArray(oauthClient.id, oldest))
    .returning({ id: oauthClient.id })
  return removed.length
}

/**
 * 등록 하나가 들어갈 자리가 있는지 답한다. 승인되지 않은 DCR 등록이 상한에 닿으면 한 시간 넘은 것 가운데
 * 가장 오래된 것을 지워 자리를 만들고, 만들 수 없으면 false다. 개수를 isolate마다 기억해, 상한에 못 미치는 동안은
 * 1분에 한 번만 센다. 다른 isolate가 그 1분에 받은 등록만큼 상한을 넘을 수 있지만, 등록 수는 주소마다 묶여 있고
 * 다음에 셀 때 넘친 만큼 지운다.
 */
export function createRegistrationGate() {
  let counted: { count: number; at: number } | null = null
  let refusedUntil = 0

  const isRecent = (at: number) =>
    counted !== null && at - counted.at < RECOUNT_INTERVAL_MS

  function takeRoom(at: number): boolean {
    if (!counted || !isRecent(at)) return false
    if (counted.count >= MAX_UNAPPROVED_DCR_CLIENTS) return false
    counted.count += 1
    return true
  }

  return async function makeRoom(now = new Date()): Promise<boolean> {
    const at = now.getTime()
    if (at < refusedUntil) return false
    if (takeRoom(at)) return true

    const found = await db.$count(oauthClient, unapprovedDcr(now))
    // 함께 들어온 등록은 모두 같은 개수를 센다. 먼저 통과한 등록이 더해 둔 개수가 있으면 그것에 이어서 센다.
    // 줄을 세우지 않는다. 앞선 요청이 취소되면 Workers에서는 뒤의 등록이 영영 기다릴 수 있다.
    counted = {
      count: Math.max(found, counted && isRecent(at) ? counted.count : 0),
      at,
    }
    if (takeRoom(at)) return true

    const excess = counted.count - MAX_UNAPPROVED_DCR_CLIENTS + 1
    // 지우는 동안 다른 등록이 `counted`를 새로 셌을 수 있다. 다 지운 뒤의 값에서 뺀다.
    const removed = await evictOldest(excess, now)
    counted.count -= removed
    if (takeRoom(at)) return true
    refusedUntil = at + REFUSAL_MS
    return false
  }
}

export const makeRoomForRegistration = createRegistrationGate()

export const registrationsByAddress = createRateLimiter(
  'client-registrations',
  {
    limit: REGISTRATIONS_PER_ADDRESS,
    windowMs: 60 * 60 * 1000,
  }
)
