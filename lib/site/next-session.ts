import type { CalendarSession } from '@/lib/site/calendar'

/** 공개 버킷을 "지금"으로 보고, 그때부터 가장 먼저 시작하는 세션을 고른다. */
export function nextSession(
  sessions: readonly CalendarSession[],
  visibilityBucket: string
): CalendarSession | null {
  const now = new Date(visibilityBucket)

  return (
    sessions
      .filter((session) => session.startAt >= now)
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())[0] ?? null
  )
}
