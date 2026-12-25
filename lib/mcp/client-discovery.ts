import 'server-only'

import { APIError, isAPIError } from 'better-auth/api'
import type { ClientDiscovery } from '@better-auth/oauth-provider'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { oauthConsent } from '@/db/schema/oauth'
import { createMemoryRateLimiter } from '@/lib/server/analytics/collect/rate-limit'
import { getClientAddress } from '@/lib/server/client-address'

const MINUTE_MS = 60_000
// 고정 창이라 창이 바뀌는 순간에는 1분에 두 배까지 지나간다. 두 배여도 라이브러리의 한도(1분에 전체 120번,
// 대상 호스트마다 30번, 동시에 전체 16개, 호스트마다 4개)를 다 쓰지 못하게 잡는다.
const PER_ADDRESS = 15
const PER_ORIGIN = 10
const TOTAL = 40
const CONCURRENT = 8
const CONCURRENT_PER_ORIGIN = 2
/** 승인된 클라이언트의 저장된 정보를 문서 대신 쓸 수 있는 시간. 라이브러리가 문서를 다시 확인하는 간격(60분)과 같다. */
const STORED_CLIENT_FRESH_MS = 60 * MINUTE_MS

async function hasConsent(clientId: string): Promise<boolean> {
  const [consent] = await db
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(eq(oauthConsent.clientId, clientId))
    .limit(1)
  return consent !== undefined
}

/** 문서를 받지도 않고 한도 때문에 거절한 오류인지. 문서가 틀렸거나 못 받은 오류는 400이다. */
function isFetchRefusal(error: unknown): boolean {
  return isAPIError(error) && error.status === 'TOO_MANY_REQUESTS'
}

function isFresh(validatedAt: Date | null | undefined): boolean {
  return (
    validatedAt != null &&
    Date.now() - new Date(validatedAt).getTime() < STORED_CLIENT_FRESH_MS
  )
}

/**
 * client_id로 URL을 보내면 로그인하지 않은 요청이어도 서버가 그 문서를 받으러 간다. 라이브러리의 받기 한도는
 * 모두가 함께 쓰므로, 아무 URL이나 보내 한도를 비우면 멤버가 쓰던 앱도 로그인과 토큰 갱신이 막힌다.
 * 그래서 멤버가 한 번도 승인하지 않은 클라이언트는 한도의 일부만 쓰게 하고 나머지를 남겨 둔다.
 *
 * 승인된 클라이언트의 client_id도 비밀이 아니다. 문서가 캐시를 금지하면 그 client_id로 요청만 보내도 받기가
 * 일어나 한도가 찬다. 그때는 한 시간 안에 문서로 확인한 저장 정보를 그대로 쓴다.
 */
export function reserveFetchesForApprovedClients(
  discovery: ClientDiscovery
): ClientDiscovery {
  const perAddress = createMemoryRateLimiter({
    limit: PER_ADDRESS,
    windowMs: MINUTE_MS,
  })
  const perOrigin = createMemoryRateLimiter({
    limit: PER_ORIGIN,
    windowMs: MINUTE_MS,
  })
  const total = createMemoryRateLimiter({ limit: TOTAL, windowMs: MINUTE_MS })
  const activeByOrigin = new Map<string, number>()
  let active = 0

  return {
    ...discovery,
    resolve: async (ctx, clientId, existing) => {
      if (existing && (await hasConsent(clientId))) {
        try {
          return await discovery.resolve(ctx, clientId, existing)
        } catch (error) {
          if (isFetchRefusal(error) && isFresh(existing.updatedAt)) {
            return existing
          }
          throw error
        }
      }

      const headers = ctx.headers ?? ctx.request?.headers
      const address = (headers && getClientAddress(headers)) ?? 'unknown'
      const { origin } = new URL(clientId)
      const activeHere = activeByOrigin.get(origin) ?? 0
      // 앞의 한도에서 거절된 요청은 뒤의 공용 몫을 쓰지 않는다.
      if (
        !perAddress.consume(address, 1) ||
        active >= CONCURRENT ||
        activeHere >= CONCURRENT_PER_ORIGIN ||
        !perOrigin.consume(origin, 1) ||
        !total.consume('all', 1)
      ) {
        throw new APIError('TOO_MANY_REQUESTS', {
          error: 'temporarily_unavailable',
          error_description: 'Too many new clients. Try again in a minute.',
        })
      }

      active += 1
      activeByOrigin.set(origin, activeHere + 1)
      try {
        return await discovery.resolve(ctx, clientId, existing)
      } finally {
        active -= 1
        const rest = (activeByOrigin.get(origin) ?? 1) - 1
        if (rest > 0) activeByOrigin.set(origin, rest)
        else activeByOrigin.delete(origin)
      }
    },
  }
}
