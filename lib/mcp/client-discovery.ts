import 'server-only'

import { APIError, isAPIError } from 'better-auth/api'
import type { ClientDiscovery } from '@better-auth/oauth-provider'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { oauthConsent } from '@/db/schema/oauth'
import { createMemoryRateLimiter } from '@/lib/server/analytics/collect/rate-limit'
import { getClientAddress } from '@/lib/server/client-address'

const MINUTE_MS = 60_000
// 고정 창이라 창이 바뀌는 순간에는 두 배까지 지나간다. 두 배여도 한 주소가 라이브러리의 호스트별 한도
// (1분에 30번)를 다 쓰지 못하게 잡는다.
const UNKNOWN_PER_ADDRESS = 10
/** 저장된 정보를 문서 대신 쓸 수 있는 시간. `updatedAt`은 문서로 확인할 때마다 바뀐다. */
const STORED_CLIENT_FRESH_MS = 60 * MINUTE_MS

async function hasConsent(clientId: string): Promise<boolean> {
  const [consent] = await db
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(eq(oauthConsent.clientId, clientId))
    .limit(1)
  return consent !== undefined
}

/** 한도 때문에 문서를 받지 않은 오류인지. 문서가 틀렸거나 못 받은 오류는 400이다. */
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
 * client_id로 URL을 보내면 로그인하지 않은 요청이어도 서버가 그 문서를 받으러 간다. 라이브러리는 받기 한도를
 * `ClientDiscovery`마다 하나씩 두고 모두가 함께 쓰므로, 아무 URL이나 보내 한도를 비우면 멤버가 쓰던 앱도
 * 로그인과 토큰 갱신이 막힌다. 그래서 한도를 셋으로 나눈다.
 *
 * - 멤버가 승인한 클라이언트
 * - 등록됐지만 아직 아무도 승인하지 않은 클라이언트
 * - 처음 보는 클라이언트. 누구나 지어낼 수 있으므로 보낸 주소마다 횟수도 제한한다.
 *
 * 등록된 client_id도 공개된 값이라, 문서가 캐시를 금지하면 그 이름으로 요청만 보내 그 한도를 비울 수 있다.
 * 그때는 한 시간 안에 문서로 확인한 저장 정보를 그대로 쓴다.
 */
export function separateClientDiscovery(
  createDiscovery: () => ClientDiscovery
): ClientDiscovery {
  const approved = createDiscovery()
  const registered = createDiscovery()
  const unknown = createDiscovery()
  const unknownPerAddress = createMemoryRateLimiter({
    limit: UNKNOWN_PER_ADDRESS,
    windowMs: MINUTE_MS,
  })

  return {
    ...approved,
    resolve: async (ctx, clientId, existing) => {
      if (!existing) {
        const headers = ctx.headers ?? ctx.request?.headers
        const address = (headers && getClientAddress(headers)) ?? 'unknown'
        if (!unknownPerAddress.consume(address, 1)) {
          throw new APIError('TOO_MANY_REQUESTS', {
            error: 'temporarily_unavailable',
            error_description: 'Too many new clients. Try again in a minute.',
          })
        }
        return unknown.resolve(ctx, clientId, existing)
      }

      const discovery = (await hasConsent(clientId)) ? approved : registered
      try {
        return await discovery.resolve(ctx, clientId, existing)
      } catch (error) {
        if (isFetchRefusal(error) && isFresh(existing.updatedAt)) {
          return existing
        }
        throw error
      }
    },
  }
}
