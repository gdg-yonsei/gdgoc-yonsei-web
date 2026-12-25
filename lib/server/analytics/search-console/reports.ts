/**
 * Search Console 응답을 6시간 재사용한다(API 할당량과 데이터 지연 때문).
 * 예외는 캐시되지 않으므로 권한·할당량 오류가 풀리면 다음 요청에 바로 반영된다.
 */
import 'server-only'

import { cacheLife, cacheTag } from 'next/cache'
import {
  querySearchAnalytics,
  type SearchAnalyticsRequest,
  type SearchAnalyticsRow,
} from '@/lib/server/analytics/search-console/client'
import { getSearchConsoleEnv } from '@/lib/server/env'

const LOCAL_TTL_MS = 6 * 60 * 60 * 1000
export const MAX_LOCAL_REPORTS = 50

const localReports = new Map<
  string,
  { rows: SearchAnalyticsRow[]; expiresAt: number }
>()

async function fetchReport(
  request: SearchAnalyticsRequest
): Promise<SearchAnalyticsRow[]> {
  const env = getSearchConsoleEnv()
  return env ? querySearchAnalytics(env, request) : []
}

/**
 * 인스턴스 간 공유 캐시에 둔다. 공개 페이지의 캐시와 같은 저장소라, 요청자가 자유롭게 적는 값(경로, 직접 고른 날짜)이
 * 든 요청에는 쓰지 않는다. 키의 가짓수가 정해져 있지 않으면 저장소가 계속 커진다.
 */
export async function fetchSharedSearchAnalytics(
  request: SearchAnalyticsRequest
): Promise<SearchAnalyticsRow[]> {
  'use cache: remote'

  cacheLife('searchConsole')
  cacheTag('search-console')

  return fetchReport(request)
}

/** 요청자가 적은 값이 든 요청. 이 프로세스의 메모리에 최근 것 `MAX_LOCAL_REPORTS`개만 둔다. */
export async function fetchLocalSearchAnalytics(
  request: SearchAnalyticsRequest
): Promise<SearchAnalyticsRow[]> {
  const key = JSON.stringify(request)
  const cached = localReports.get(key)
  localReports.delete(key)
  if (cached && cached.expiresAt > Date.now()) {
    // 다시 넣어 가장 최근에 쓴 것으로 만든다.
    localReports.set(key, cached)
    return cached.rows
  }

  const rows = await fetchReport(request)
  localReports.set(key, { rows, expiresAt: Date.now() + LOCAL_TTL_MS })
  if (localReports.size > MAX_LOCAL_REPORTS) {
    localReports.delete(localReports.keys().next().value!)
  }
  return rows
}
