/**
 * 검증된 배치를 한 번에(D1 batch 하나로) 저장한다. 조회를 먼저 넣고, 나머지 이벤트는 DB에 있는 조회에만 붙인다.
 * 비콘은 유실·중복될 수 있으므로 없는 조회의 이벤트는 건너뛰고, 같은 조회는 한 번만 넣는다.
 * 같은 행은 한 번씩만 쓴다. D1은 쓰기를 하나씩 실행하므로 행을 잠그는 순서는 신경 쓰지 않는다.
 */
import 'server-only'

import { and, count, eq, max, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import {
  guard,
  inList,
  insertAll,
  isGuardFailure,
  runBatch,
  type Statement,
} from '@/db/batch'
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

/** 같은 세션의 배치가 계속 끼어들 때 포기하기까지의 시도 수. */
const MAX_ATTEMPTS = 5

type SessionWrite = { firstView?: ParsedPageView; lastSeenAt: Date }

function occurredAt(now: Date, ageMs: number) {
  return new Date(now.getTime() - Math.min(ageMs, MAX_EVENT_AGE_MS))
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

/** 배치가 의존하는 저장된 상태. 한 batch로 읽어 서로 같은 시점의 값이다. */
async function readStored(views: ParsedPageView[], pageViewIds: string[]) {
  const { id, sessionId, sequence } = analyticsPageViews
  const inSessions = inList(sessionId, [
    ...new Set(views.map((view) => view.sessionId)),
  ])
  const [known, sessions, taken] = await db.batch([
    db
      .select({ id, sessionId })
      .from(analyticsPageViews)
      .where(inList(id, [...new Set(pageViewIds)])),
    db
      .select({ sessionId, count: count().as('count'), last: max(sequence) })
      .from(analyticsPageViews)
      .where(inSessions)
      .groupBy(sessionId),
    db
      .select({ sessionId, sequence })
      .from(analyticsPageViews)
      .where(
        and(
          inSessions,
          inList(sequence, [...new Set(views.map((view) => view.sequence))])
        )
      ),
  ])
  return { known, sessions, taken }
}

type StoredState = Awaited<ReturnType<typeof readStored>>

/**
 * 조회 id별로 저장할 순번. 순번은 브라우저가 세므로 탭 두 개를 함께 쓴 방문이나 조작된 요청에서는 겹친다.
 * 이미 쓰인 순번이면 그 세션의 마지막 순번 뒤로 옮긴다.
 */
function assignSequences(
  views: ParsedPageView[],
  { taken, sessions }: StoredState
): Map<string, number> {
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

  const lastBySession = new Map(
    sessions.map((row) => [row.sessionId, row.last ?? 0])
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

/**
 * 읽은 뒤로 이 세션들에 조회가 더 저장되지 않았는지. 조회는 추가만 되므로 개수가 같으면 순번과 상한 계산도 그대로다.
 */
function noNewViews(views: ParsedPageView[], { sessions }: StoredState): SQL {
  const counts: Record<string, number> = Object.fromEntries(
    views.map((view) => [view.sessionId, 0])
  )
  for (const row of sessions) counts[row.sessionId] = row.count
  return sql`not exists (
    select 1 from json_each(${JSON.stringify(counts)}) as seen
    where seen.value <> (select count(*) from ${analyticsPageViews} where ${analyticsPageViews.sessionId} = seen.key)
  )`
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

  // 로그인 확인도 DB를 읽는다. 저장할 내용을 정하기 전에 끝내야 다른 배치가 끼어들 틈이 짧다.
  const isInternal = views.length > 0 && (await context.resolveIsInternal())

  // 같은 세션의 다른 배치가 읽기와 쓰기 사이에 끼어들면 다시 읽고 정한다.
  for (let attempt = 1; ; attempt += 1) {
    const stored = await readStored(
      views,
      others.map((event) => event.pageViewId)
    )
    const writes = planWrites(events, views, others, stored, {
      isInternal,
      context,
    })
    if (writes.length === 0) return
    try {
      await runBatch([guard(noNewViews(views, stored)), ...writes])
      return
    } catch (error) {
      if (!isGuardFailure(error) || attempt === MAX_ATTEMPTS) throw error
    }
  }
}

/** 저장할 문장들. 이벤트의 세션은 클라이언트 값 대신 DB의 조회 행에서 가져온다. */
function planWrites(
  events: ParsedAnalyticsEvent[],
  views: ParsedPageView[],
  others: Exclude<ParsedAnalyticsEvent, ParsedPageView>[],
  stored: StoredState,
  { isInternal, context }: { isInternal: boolean; context: CollectContext }
): Statement[] {
  const writes: Statement[] = []
  // 이 배치가 넣을 조회는 아직 DB에 없다.
  const sessionByPageView = new Map(
    views.map((view) => [view.pageViewId, view.sessionId])
  )
  const storedPageViews = new Set<string>()
  for (const row of stored.known) {
    sessionByPageView.set(row.id, row.sessionId)
    storedPageViews.add(row.id)
  }

  const viewCountBySession = new Map(
    stored.sessions.map((row) => [row.sessionId, row.count])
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
      writes.push(
        db
          .insert(analyticsSessions)
          .values(sessionValues(firstView, lastSeenAt, isInternal, context))
          // 이미 있는 세션이면 마지막 활동 시각만 갱신한다.
          .onConflictDoUpdate({
            target: analyticsSessions.id,
            set: {
              lastSeenAt: sql`max(${analyticsSessions.lastSeenAt}, excluded."lastSeenAt")`,
            },
          })
      )
    } else {
      writes.push(
        db
          .update(analyticsSessions)
          .set({
            lastSeenAt: sql`max(${analyticsSessions.lastSeenAt}, ${lastSeenAt.getTime()})`,
          })
          .where(eq(analyticsSessions.id, sessionId))
      )
    }
  }

  if (acceptedViews.length > 0) {
    // 순번은 배치에 적힌 순서대로 정한다. `acceptedViews`는 id 순이다.
    const sequences = assignSequences(
      events.filter(
        (event): event is ParsedPageView =>
          event.type === 'page_view' && accepted.has(event)
      ),
      stored
    )
    writes.push(
      ...insertAll(
        analyticsPageViews,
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
      ).map((insert) => insert.onConflictDoNothing())
    )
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
        engagementMs: Math.max(previous?.engagementMs ?? 0, event.engagementMs),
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
    writes.push(
      db
        .update(analyticsPageViews)
        .set({
          engagementMs: sql`max(${analyticsPageViews.engagementMs}, ${engagementMs})`,
          maxScrollPercent: sql`max(${analyticsPageViews.maxScrollPercent}, ${maxScrollPercent})`,
        })
        .where(eq(analyticsPageViews.id, pageViewId))
    )
  }

  writes.push(...insertAll(analyticsEvents, eventRows))
  return writes
}
