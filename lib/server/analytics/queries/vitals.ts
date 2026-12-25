/** Web Vitals 보고서. Google 평가와 같이 75번째 백분위(p75)를 대표값으로 쓴다. */
import 'server-only'

import { sql, type SQL } from 'drizzle-orm'
import type { TimeBucket } from '@/lib/analytics/date-range'
import { WEB_VITAL_NAMES, type WebVitalName } from '@/lib/analytics/events'
import type { AnalyticsFilter } from '@/lib/analytics/filters'
import {
  bucketSql,
  pageConditions,
  sessionConditions,
  timestampParam,
  whereAll,
  type QueryExecutor,
} from '@/lib/server/analytics/queries/sql'

export type VitalSummary = {
  metric: WebVitalName
  p75: number | null
  good: number
  needsImprovement: number
  poor: number
  samples: number
}

export type WebVitalsReport = {
  summary: VitalSummary[]
  series: Array<{ bucket: string; metric: WebVitalName; p75: number }>
  byDevice: Array<{
    deviceType: string
    metric: WebVitalName
    p75: number
    samples: number
  }>
  slowestPages: Array<{
    path: string
    metric: WebVitalName
    p75: number
    samples: number
  }>
}

// 표본이 너무 적은 페이지는 순위를 왜곡하므로 뺀다.
const MIN_PAGE_SAMPLES = 5

function vitalEvents(input: {
  filter: AnalyticsFilter
  start: Date
  end: Date
}): SQL {
  return sql`
    ve AS (
      SELECT e.metric, e.value, e.rating, e.path, s."deviceType", e."occurredAt"
      FROM analytics_events e
      JOIN analytics_sessions s ON s.id = e."sessionId"
      JOIN analytics_page_views v ON v.id = e."pageViewId"
      WHERE e.name = 'web_vital'
        AND e."occurredAt" >= ${timestampParam(input.start)}
        AND e."occurredAt" < ${timestampParam(input.end)}
        AND ${whereAll([...sessionConditions(input.filter, 's'), ...pageConditions(input.filter, 'v')])}
    )`
}

/** 지표마다, 그리고 묶음(`by`)마다 값에 순위를 매긴 CTE. SQLite에는 백분위 함수가 없어 `P75`가 이 순위로 계산한다. */
function rankedVitals(input: Parameters<typeof vitalEvents>[0], by: SQL): SQL {
  return sql`${vitalEvents(input)},
    ranked AS (
      SELECT ve.*, ${by} AS vital_group,
        0.75 * (count(ve.value) OVER grouped - 1) AS p75_rank,
        row_number() OVER (grouped ORDER BY ve.value NULLS LAST) - 1 AS value_rank
      FROM ve WINDOW grouped AS (PARTITION BY ${by}, ve.metric)
    )`
}

// percentile_cont(0.75)와 같이 순위가 정수로 떨어지지 않으면 앞뒤 값을 비율로 나눈다.
const AT_FLOOR = sql`max(value) FILTER (WHERE value_rank = floor(p75_rank))`
const AT_CEIL = sql`max(value) FILTER (WHERE value_rank = ceil(p75_rank))`
const P75 = sql`(${AT_FLOOR} + (max(p75_rank) - floor(max(p75_rank))) * (${AT_CEIL} - ${AT_FLOOR}))`

export async function getWebVitals(
  executor: QueryExecutor,
  input: { filter: AnalyticsFilter; start: Date; end: Date; bucket: TimeBucket }
): Promise<WebVitalsReport> {
  const summaryRows = await executor.all<{
    metric: WebVitalName
    p75: number
    good: number
    ni: number
    poor: number
    samples: number
  }>(sql`
      WITH ${rankedVitals(input, sql`NULL`)}
      SELECT metric, ${P75} AS p75,
        count(*) FILTER (WHERE rating = 'good') AS good,
        count(*) FILTER (WHERE rating = 'needs-improvement') AS ni,
        count(*) FILTER (WHERE rating = 'poor') AS poor,
        count(*) AS samples
      FROM ranked GROUP BY metric
    `)
  const series = await executor.all<{
    bucket: string
    metric: WebVitalName
    p75: number
  }>(sql`
      WITH ${rankedVitals(input, bucketSql(sql`ve."occurredAt"`, input.bucket))}
      SELECT vital_group AS bucket, metric, ${P75} AS p75
      FROM ranked GROUP BY 1, 2 ORDER BY 1, 2
    `)
  const byDevice = await executor.all<{
    deviceType: string
    metric: WebVitalName
    p75: number
    samples: number
  }>(sql`
      WITH ${rankedVitals(input, sql`ve."deviceType"`)}
      SELECT vital_group AS "deviceType", metric, ${P75} AS p75, count(*) AS samples
      FROM ranked GROUP BY 1, 2 ORDER BY 1, 2
    `)
  const slowestPages = await executor.all<{
    path: string
    metric: WebVitalName
    p75: number
    samples: number
  }>(sql`
      WITH ${rankedVitals(input, sql`ve.path`)}
      SELECT vital_group AS path, metric, ${P75} AS p75, count(*) AS samples
      FROM ranked WHERE metric IN ('LCP', 'INP', 'CLS')
      GROUP BY 1, 2 HAVING count(*) >= ${MIN_PAGE_SAMPLES}
      ORDER BY p75 DESC LIMIT 20
    `)

  const byMetric = new Map(summaryRows.map((row) => [row.metric, row]))
  return {
    summary: WEB_VITAL_NAMES.map((metric) => {
      const row = byMetric.get(metric)
      return {
        metric,
        p75: row ? Number(row.p75) : null,
        good: Number(row?.good ?? 0),
        needsImprovement: Number(row?.ni ?? 0),
        poor: Number(row?.poor ?? 0),
        samples: Number(row?.samples ?? 0),
      }
    }),
    series: series.map((row) => ({ ...row, p75: Number(row.p75) })),
    byDevice: byDevice.map((row) => ({
      ...row,
      p75: Number(row.p75),
      samples: Number(row.samples),
    })),
    slowestPages: slowestPages.map((row) => ({
      ...row,
      p75: Number(row.p75),
      samples: Number(row.samples),
    })),
  }
}
