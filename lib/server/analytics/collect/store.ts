/**
 * 검증된 배치를 한 트랜잭션으로 저장한다. 조회를 먼저 넣고, 나머지 이벤트는 DB에 있는 조회에만 붙인다.
 * 비콘은 유실·중복될 수 있으므로 없는 조회의 이벤트는 건너뛰고, 같은 조회는 한 번만 넣는다.
 * 행은 id 순서로 한 번씩만 쓴다. 배치가 적은 순서대로 잠그면 엇갈린 배치끼리 교착한다.
 */
import 'server-only'

import { and, eq, inArray, max, sql } from 'drizzle-orm'
import { db } from '@/db'
import {
  analyticsEvents,
  analyticsPageViews,
  analyticsSessions,
} from '@/db/schema/analytics'
import { MAX_EVENT_AGE_MS } from '@/lib/analytics/constants'
import { classifyChannel } from '@/lib/server/analytics/collect/channel'
import {
  localeFromPath,
  normalizePath,
  parseReferrer,
} from '@/lib/server/analytics/collect/normalize'
import type {
  ParsedAnalyticsEvent,
  ParsedPageView,
} from '@/lib/server/analytics/collect/schema'
import { countryFromTimezone } from '@/lib/server/analytics/collect/timezone-country'
import type { ParsedUserAgent } from '@/lib/server/analytics/collect/user-agent'

/** 요청 단위 값. `resolveIsInternal`은 조회가 있는 배치에서만 부른다(세션을 만들 수 있는 것은 조회뿐이다). */
export type CollectContext = {
  now: Date
  siteHost: string
  userAgent: ParsedUserAgent
  resolveIsInternal: () => Promise<boolean>
}

/** 한 세션에 저장하는 조회 수의 상한. 실제 방문은 수십 개를 넘지 않는다. 넘는 조회와 그 이벤트는 버린다. */
export const MAX_PAGE_VIEWS_PER_SESSION = 500

type SessionWrite = { firstView?: ParsedPageView; lastSeenAt: Date }

function occurredAt(now: Date, ageMs: number) {
  return new Date(now.getTime() - Math.min(ageMs, MAX_EVENT_AGE_MS))
}

// 드라이버마다 Date 직렬화가 달라 raw SQL에는 ISO 문자열을 timestamp로 캐스팅해 넘긴다.
function timestampParam(date: Date) {
  return sql`${date.toISOString()}::timestamp`
}

function sessionValues(
  view: ParsedPageView,
  lastSeenAt: Date,
  isInternal: boolean,
  context: CollectContext
) {
  const referrer = parseReferrer(view.referrer, context.siteHost)
  const utm = view.utm ?? {}
  const path = normalizePath(view.path)
  return {
    id: view.sessionId,
    visitorId: view.visitorId,
    startedAt: occurredAt(context.now, view.ageMs),
    lastSeenAt,
    isNewVisitor: view.isNewVisitor,
    isInternal,
    landingPath: path,
    referrerHost: referrer?.host ?? null,
    referrerPath: referrer?.path ?? null,
    utmSource: utm.source ?? null,
    utmMedium: utm.medium ?? null,
    utmCampaign: utm.campaign ?? null,
    utmTerm: utm.term ?? null,
    utmContent: utm.content ?? null,
    channel: classifyChannel({
      referrerHost: referrer?.host ?? null,
      utmSource: utm.source,
      utmMedium: utm.medium,
      hasUtm: Object.keys(utm).length > 0,
    }),
    deviceType: context.userAgent.deviceType,
    browser: context.userAgent.browser,
    os: context.userAgent.os,
    screenWidth: view.screenWidth ?? null,
    screenHeight: view.screenHeight ?? null,
    language: view.language ?? null,
    timezone: view.timezone ?? null,
    country: countryFromTimezone(view.timezone),
  }
}

/**
 * 조회 id별로 저장할 순번. 순번은 브라우저가 세므로 탭 두 개를 함께 쓴 방문이나 조작된 요청에서는 겹친다.
 * 이미 쓰인 순번이면 그 세션의 마지막 순번 뒤로 옮긴다. 세션 행을 잠근 뒤에 불러야 그사이에 새로 겹치지 않는다.
 */
async function assignSequences(
  tx: Pick<typeof db, 'select'>,
  views: ParsedPageView[]
): Promise<Map<string, number>> {
  const { sessionId, sequence } = analyticsPageViews
  const inSessions = inArray(sessionId, [
    ...new Set(views.map((view) => view.sessionId)),
  ])
  const taken = await tx
    .select({ sessionId, sequence })
    .from(analyticsPageViews)
    .where(
      and(
        inSessions,
        inArray(sequence, [...new Set(views.map((view) => view.sequence))])
      )
    )
  const used = new Set(taken.map((row) => `${row.sessionId} ${row.sequence}`))

  const assigned = new Map<string, number>()
  const moved: ParsedPageView[] = []
  for (const view of views) {
    const key = `${view.sessionId} ${view.sequence}`
    if (used.has(key)) {
      moved.push(view)
      continue
    }
    used.add(key)
    assigned.set(view.pageViewId, view.sequence)
  }
  if (moved.length === 0) return assigned

  const lasts = await tx
    .select({ sessionId, last: max(sequence) })
    .from(analyticsPageViews)
    .where(inSessions)
    .groupBy(sessionId)
  const lastBySession = new Map(
    lasts.map((row) => [row.sessionId, row.last ?? 0])
  )
  for (const view of views) {
    const last = lastBySession.get(view.sessionId) ?? 0
    lastBySession.set(
      view.sessionId,
      Math.max(last, assigned.get(view.pageViewId) ?? 0)
    )
  }
  for (const view of moved) {
    const next = lastBySession.get(view.sessionId)! + 1
    lastBySession.set(view.sessionId, next)
    assigned.set(view.pageViewId, next)
  }
  return assigned
}

/** 저장 실패는 호출자(수집 핸들러)가 로그로 남긴다. 부분 저장 없이 배치 전체가 롤백된다. */
export async function storeAnalyticsBatch(
  events: ParsedAnalyticsEvent[],
  context: CollectContext
): Promise<void> {
  // 같은 조회가 두 번 오면 처음 것만 쓴다.
  const views = [
    ...new Map(
      events
        .filter((event) => event.type === 'page_view')
        .reverse()
        .map((event) => [event.pageViewId, event])
    ).values(),
  ].sort((a, b) => (a.pageViewId < b.pageViewId ? -1 : 1))
  const others = events.filter((event) => event.type !== 'page_view')

  // 로그인 확인은 전역 풀에서 쿼리한다. 트랜잭션이 연결을 쥔 채 이 쿼리를 기다리면
  // 동시 요청 몇 개로 풀 전체가 멈추므로 트랜잭션을 열기 전에 끝낸다.
  const isInternal = views.length > 0 && (await context.resolveIsInternal())

  await db.transaction(async (tx) => {
    // 잠금을 오래 기다리거나 느린 문장은 버린다. 수집이 풀의 연결을 붙잡지 않게 한다.
    // 트랜잭션이 쿼리 없이 멈춰 있으면 Postgres가 연결을 끊어 풀로 돌려준다.
    await tx.execute(
      sql`SELECT set_config('lock_timeout', '500ms', true), set_config('statement_timeout', '5s', true), set_config('idle_in_transaction_session_timeout', '5s', true)`
    )

    // 이벤트의 세션은 클라이언트 값 대신 DB의 조회 행에서 가져온다. 이 배치가 넣을 조회는 아직 DB에 없다.
    const sessionByPageView = new Map(
      views.map((view) => [view.pageViewId, view.sessionId])
    )
    const storedPageViews = new Set<string>()
    if (others.length > 0) {
      const known = await tx
        .select({
          id: analyticsPageViews.id,
          sessionId: analyticsPageViews.sessionId,
        })
        .from(analyticsPageViews)
        .where(
          inArray(analyticsPageViews.id, [
            ...new Set(others.map((event) => event.pageViewId)),
          ])
        )
      for (const row of known) {
        sessionByPageView.set(row.id, row.sessionId)
        storedPageViews.add(row.id)
      }
    }

    const viewCounts =
      views.length > 0
        ? await tx
            .select({
              sessionId: analyticsPageViews.sessionId,
              count: sql<number>`count(*)::int`,
            })
            .from(analyticsPageViews)
            .where(
              inArray(analyticsPageViews.sessionId, [
                ...new Set(views.map((view) => view.sessionId)),
              ])
            )
            .groupBy(analyticsPageViews.sessionId)
        : []
    const viewCountBySession = new Map(
      viewCounts.map((row) => [row.sessionId, row.count])
    )
    const acceptedViews = views.filter((view) => {
      const count = viewCountBySession.get(view.sessionId) ?? 0
      if (count >= MAX_PAGE_VIEWS_PER_SESSION) {
        // 버린 조회에 딸린 이벤트도 버린다. 이미 저장된 조회의 중복 비콘이면 이벤트는 받는다.
        if (!storedPageViews.has(view.pageViewId))
          sessionByPageView.delete(view.pageViewId)
        return false
      }
      viewCountBySession.set(view.sessionId, count + 1)
      return true
    })

    // 세션마다 쓸 내용을 먼저 모은다: 세션을 만들 첫 조회와 가장 늦은 활동 시각.
    const sessionWrites = new Map<string, SessionWrite>()
    const touch = (sessionId: string, at: Date, view?: ParsedPageView) => {
      const write = sessionWrites.get(sessionId)
      if (!write) {
        sessionWrites.set(sessionId, { firstView: view, lastSeenAt: at })
        return
      }
      write.firstView ??= view
      if (write.lastSeenAt < at) write.lastSeenAt = at
    }
    // 세션 속성은 배치에서 먼저 온 조회의 값이다. `views`는 id 순이라 원래 순서로 다시 훑는다.
    const accepted = new Set(acceptedViews)
    for (const event of events) {
      if (event.type === 'page_view') {
        if (accepted.has(event))
          touch(event.sessionId, occurredAt(context.now, event.ageMs), event)
        continue
      }
      const sessionId = sessionByPageView.get(event.pageViewId)
      if (sessionId) touch(sessionId, occurredAt(context.now, event.ageMs))
    }

    for (const sessionId of [...sessionWrites.keys()].sort()) {
      const { firstView, lastSeenAt } = sessionWrites.get(sessionId)!
      if (firstView) {
        await tx
          .insert(analyticsSessions)
          .values(sessionValues(firstView, lastSeenAt, isInternal, context))
          // 이미 있는 세션이면 마지막 활동 시각만 갱신한다.
          .onConflictDoUpdate({
            target: analyticsSessions.id,
            set: {
              lastSeenAt: sql`GREATEST(${analyticsSessions.lastSeenAt}, excluded."lastSeenAt")`,
            },
          })
      } else {
        await tx
          .update(analyticsSessions)
          .set({
            lastSeenAt: sql`GREATEST(${analyticsSessions.lastSeenAt}, ${timestampParam(lastSeenAt)})`,
          })
          .where(eq(analyticsSessions.id, sessionId))
      }
    }

    if (acceptedViews.length > 0) {
      // 순번은 배치에 적힌 순서대로 정한다. `acceptedViews`는 id 순이다.
      const sequences = await assignSequences(
        tx,
        events.filter(
          (event): event is ParsedPageView =>
            event.type === 'page_view' && accepted.has(event)
        )
      )
      await tx
        .insert(analyticsPageViews)
        .values(
          acceptedViews.map((view) => {
            const path = normalizePath(view.path)
            return {
              id: view.pageViewId,
              sessionId: view.sessionId,
              visitorId: view.visitorId,
              occurredAt: occurredAt(context.now, view.ageMs),
              sequence: sequences.get(view.pageViewId)!,
              path,
              locale: localeFromPath(path),
              title: view.title ?? null,
              isNotFound: view.isNotFound,
            }
          })
        )
        .onConflictDoNothing()
    }

    // 같은 조회의 체류 이벤트는 큰 값 하나로 합쳐 조회 행을 id 순서로 한 번씩만 갱신한다.
    const engagementByPageView = new Map<
      string,
      { engagementMs: number; maxScrollPercent: number }
    >()
    const eventRows: Array<typeof analyticsEvents.$inferInsert> = []
    for (const event of others) {
      const sessionId = sessionByPageView.get(event.pageViewId)
      if (!sessionId) continue

      if (event.type === 'engagement') {
        const previous = engagementByPageView.get(event.pageViewId)
        engagementByPageView.set(event.pageViewId, {
          engagementMs: Math.max(
            previous?.engagementMs ?? 0,
            event.engagementMs
          ),
          maxScrollPercent: Math.max(
            previous?.maxScrollPercent ?? 0,
            event.maxScrollPercent
          ),
        })
        continue
      }

      const click = event.type === 'click' ? event : null
      const vital = event.type === 'web_vital' ? event : null
      eventRows.push({
        sessionId,
        pageViewId: event.pageViewId,
        occurredAt: occurredAt(context.now, event.ageMs),
        name: click ? click.kind : 'web_vital',
        path: normalizePath(event.path),
        label: click?.label ?? null,
        targetUrl: click?.targetUrl ?? null,
        metric: vital?.metric ?? null,
        rating: vital?.rating ?? null,
        value: vital?.value ?? null,
      })
    }

    for (const pageViewId of [...engagementByPageView.keys()].sort()) {
      const { engagementMs, maxScrollPercent } =
        engagementByPageView.get(pageViewId)!
      await tx
        .update(analyticsPageViews)
        .set({
          engagementMs: sql`GREATEST(${analyticsPageViews.engagementMs}, ${engagementMs})`,
          maxScrollPercent: sql`GREATEST(${analyticsPageViews.maxScrollPercent}, ${maxScrollPercent})`,
        })
        .where(eq(analyticsPageViews.id, pageViewId))
    }

    if (eventRows.length > 0) await tx.insert(analyticsEvents).values(eventRows)
  })
}
