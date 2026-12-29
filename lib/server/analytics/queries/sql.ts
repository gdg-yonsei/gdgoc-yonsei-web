/**
 * 분석 쿼리 공용 도구. 시각은 UTC 밀리초로 저장하므로 서울 구간은 9시간을 더해 자른다.
 */
import 'server-only'

import { sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import { CONTENT_GROUP_RULES } from '@/lib/analytics/content-groups'
import type { TimeBucket } from '@/lib/analytics/date-range'
import type { AnalyticsFilter } from '@/lib/analytics/filters'
import { createConcurrencyLimiter } from '@/lib/server/analytics/concurrency'

export type QueryExecutor = { all: <T>(query: SQL) => Promise<T[]> }

/** 보고서 하나가 쓸 수 있는 전체 시간. 넘으면 다음 문장을 보내지 않는다. */
const READ_BUDGET_MS = 20_000
// D1은 쿼리를 하나씩 실행한다. 분석 읽기가 다른 요청을 밀어내지 않게 isolate마다 한 번에 3개까지만 돌린다.
// 20개까지 기다리고 그 이상은 바로 거절한다.
const readSlots = createConcurrencyLimiter({
  limit: 3,
  maxWaiting: 20,
  // 전체 예산(20초)에 이미 보낸 문장의 D1 상한(30초)을 더한 것보다 길다.
  maxHoldMs: 60_000,
})

/** 분석 읽기가 밀려 이번 요청을 받지 않았다. 서비스가 "잠시 뒤 다시"로 바꾼다. */
export class AnalyticsBusyError extends Error {}

class ReadBudgetError extends Error {}

/**
 * 무거운 기간 보고서가 DB를 오래 붙잡지 않게 전체 20초에서 끊는다. D1에는 문장 제한 시간을 정하는 방법이 없어
 * 이미 보낸 문장은 D1의 상한(30초)까지 돌 수 있다.
 */
export async function withAnalyticsTimeout<T>(
  work: (executor: QueryExecutor) => Promise<T>
): Promise<T> {
  const release = await readSlots.acquire()
  if (!release) throw new AnalyticsBusyError('Too many analytics reads')
  const deadline = Date.now() + READ_BUDGET_MS
  try {
    return await work({
      all: async (query) => {
        if (Date.now() >= deadline) {
          throw new ReadBudgetError('Analytics read ran out of time')
        }
        return db.all(query)
      },
    })
  } finally {
    release()
  }
}

// D1은 오류 코드 없이 글자만 준다. 실행 시간과 CPU 상한을 넘었을 때의 글자다.
const D1_TIMEOUT = /exceeded timeout|exceeded its CPU time limit/

export function isQueryTimeout(error: unknown): boolean {
  if (error instanceof ReadBudgetError) return true
  if (!(error instanceof Error)) return false
  return D1_TIMEOUT.test(error.message) || isQueryTimeout(error.cause)
}

/** D1은 숫자 매개변수를 실수로 묶는다. 그대로 나누면 정수 나눗셈이 되지 않으므로 정수로 바꾼다. */
export function timestampParam(date: Date): SQL {
  return sql`cast(${date.getTime()} as integer)`
}

/** 서울 시각의 `strftime`. 컬럼은 UTC 밀리초다. */
export function seoulTime(column: SQL, format: string, ...modifiers: string[]) {
  return sql.join([
    sql`strftime(${sql.raw(`'${format}'`)}, ${column} / 1000, 'unixepoch', '+9 hours'`,
    ...modifiers.map((modifier) => sql.raw(`, '${modifier}'`)),
    sql`)`,
  ])
}

/** `lib/analytics/date-range.ts`의 `bucketKeys`와 같은 키를 만든다. */
export function bucketSql(column: SQL, bucket: TimeBucket): SQL {
  if (bucket === 'hour') return seoulTime(column, '%Y-%m-%dT%H')
  // 그 주의 일요일로 간 뒤 엿새를 되돌리면 월요일이다.
  if (bucket === 'week')
    return seoulTime(column, '%Y-%m-%d', 'weekday 0', '-6 days')
  return seoulTime(column, '%Y-%m-%d')
}

/** 규칙은 코드에 있는 상수라 매개변수로 넘기지 않는다. 한 쿼리에 여러 번 들어가 매개변수 제한을 넘기 때문이다. */
export function contentGroupSql(column: SQL): SQL {
  const rest = sql`substr(${column}, 4)`
  const matches = (glob: string) => sql`${rest} GLOB ${sql.raw(`'${glob}'`)}`
  const cases = CONTENT_GROUP_RULES.map(({ group, globs, exceptGlob }) => {
    const any = sql`(${sql.join(globs.map(matches), sql` OR `)})`
    const condition = exceptGlob
      ? sql`${any} AND NOT ${matches(exceptGlob)}`
      : any
    return sql`WHEN ${condition} THEN ${sql.raw(`'${group}'`)}`
  })
  return sql`(CASE WHEN substr(${column}, 1, 3) NOT IN ('/en', '/ko') THEN 'other' ${sql.join(cases, sql` `)} ELSE 'other' END)`
}

/** 세션 속성 필터(기간 제외). `alias`는 analytics_sessions 별칭이다. */
export function sessionConditions(
  filter: AnalyticsFilter,
  alias: string
): SQL[] {
  const s = sql.raw(`"${alias}"`)
  const conditions: SQL[] = []
  if (!filter.includeInternal) conditions.push(sql`NOT ${s}."isInternal"`)
  if (filter.channel) conditions.push(sql`${s}.channel = ${filter.channel}`)
  if (filter.device) conditions.push(sql`${s}."deviceType" = ${filter.device}`)
  if (filter.country) conditions.push(sql`${s}.country = ${filter.country}`)
  if (filter.visitor)
    conditions.push(sql`${s}."isNewVisitor" = ${filter.visitor === 'new'}`)
  return conditions
}

/** 페이지 속성 필터. `alias`는 analytics_page_views 별칭이다. */
export function pageConditions(filter: AnalyticsFilter, alias: string): SQL[] {
  const v = sql.raw(`"${alias}"`)
  const conditions: SQL[] = []
  if (filter.locale) conditions.push(sql`${v}.locale = ${filter.locale}`)
  if (filter.contentGroup)
    conditions.push(
      sql`${contentGroupSql(sql`${v}.path`)} = ${filter.contentGroup}`
    )
  if (filter.path)
    conditions.push(
      // LIKE 패턴은 50바이트를 넘을 수 없어 긴 경로로 거르지 못한다.
      sql`instr(lower(${v}.path), lower(${filter.path})) > 0`
    )
  return conditions
}

export function whereAll(conditions: SQL[]): SQL {
  return conditions.length > 0 ? sql.join(conditions, sql` AND `) : sql`TRUE`
}
