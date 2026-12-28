import { describe, expect, it } from 'vitest'
import type { CalendarSession } from '@/lib/site/calendar'
import { nextSession } from '@/lib/site/next-session'

const at = (id: string, startAt: string): CalendarSession => ({
  id,
  name: id,
  nameKo: id,
  category: 'tech_talk',
  startAt: new Date(startAt),
  endAt: null,
  location: null,
  locationKo: null,
  partName: null,
  generationName: '26-27',
})

const now = '2026-12-28T19:00:00.000Z'

describe('nextSession', () => {
  it('picks the earliest session from now on, in any input order', () => {
    expect(
      nextSession(
        [
          at('later', '2027-02-02T19:00:00.000Z'),
          at('past', '2026-12-22T19:00:00.000Z'),
          at('next', '2027-01-05T19:00:00.000Z'),
        ],
        now
      )?.id
    ).toBe('next')
  })

  it('still counts a session that starts at the bucket itself', () => {
    expect(nextSession([at('tonight', now)], now)?.id).toBe('tonight')
  })

  it('is null when nothing is scheduled', () => {
    expect(
      nextSession([at('past', '2026-12-22T19:00:00.000Z')], now)
    ).toBeNull()
  })
})
