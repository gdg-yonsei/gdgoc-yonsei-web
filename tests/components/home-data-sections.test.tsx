import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { CalendarSession } from '@/lib/site/calendar'
import type { LogSession } from '@/lib/site/session-log'
import type { ShowcaseProject } from '@/lib/site/project-showcase'

const {
  mockGetSessionArchive,
  mockGetCalendarSessions,
  mockGetProjectShowcase,
} = vi.hoisted(() => ({
  mockGetSessionArchive: vi.fn(),
  mockGetCalendarSessions: vi.fn(),
  mockGetProjectShowcase: vi.fn(),
}))

vi.mock('@/lib/server/queries/public/sessions', () => ({
  getSessionArchive: mockGetSessionArchive,
  getCalendarSessions: mockGetCalendarSessions,
}))
vi.mock('@/lib/server/queries/public/projects', () => ({
  getProjectShowcase: mockGetProjectShowcase,
}))
vi.mock('@/lib/server/cache/session-visibility', () => ({
  getCachedSessionVisibilityBucket: vi.fn(
    async () => '2026-01-01T00:00:00.000Z'
  ),
}))

import { LatestLogList } from '@/app/(home)/[lang]/_components/home/latest-log'
import { FeaturedReleasesList } from '@/app/(home)/[lang]/_components/home/featured-releases'

const sessionOn = (id: string, day: number): LogSession => ({
  id,
  name: `Session ${id}`,
  nameKo: `세션 ${id}`,
  category: 'tech_talk',
  type: null,
  mainImage: '/session-default.png',
  startAt: new Date(Date.UTC(2025, 10, day, 19)),
  endAt: null,
  location: null,
  locationKo: null,
  createdAt: new Date('2025-10-01T00:00:00.000Z'),
  updatedAt: new Date('2025-10-01T00:00:00.000Z'),
  partName: 'Cloud',
  generationName: '25-26',
  generationStartDate: '2025-03-01',
})

const upcoming: CalendarSession = {
  id: 'next',
  name: 'Workers in production',
  nameKo: '운영 환경의 Workers',
  category: 'tech_talk',
  startAt: new Date('2026-01-06T19:00:00.000Z'),
  endAt: new Date('2026-01-06T21:00:00.000Z'),
  location: 'Room B201',
  locationKo: 'B201호',
  partName: 'Cloud',
  generationName: '25-26',
}

const projectAt = (id: string, month: number): ShowcaseProject => ({
  id,
  name: `Project ${id}`,
  nameKo: null,
  description: 'desc',
  descriptionKo: null,
  mainImage: '/project-default.png',
  repoUrl: null,
  demoUrl: null,
  createdAt: new Date('2025-03-01T00:00:00.000Z'),
  updatedAt: new Date(Date.UTC(2025, month, 1)),
  generationName: '25-26',
  generationStartDate: '2025-03-01',
  tags: [],
  contributors: [],
})

describe('home data sections', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCalendarSessions.mockResolvedValue([])
  })

  it('lists the six newest sessions as past ones, newest first', async () => {
    mockGetSessionArchive.mockResolvedValue(
      [3, 9, 1, 12, 7, 5, 20, 14].map((day) => sessionOn(`d${day}`, day))
    )
    render(await LatestLogList({ lang: 'en' }))

    expect(
      screen.getByRole('heading', { level: 3, name: 'Past sessions' })
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('heading', { level: 4 })
        .map((heading) => heading.textContent)
    ).toEqual([
      'Session d20',
      'Session d14',
      'Session d12',
      'Session d9',
      'Session d7',
      'Session d5',
    ])
  })

  it('announces the next session and sends people to the calendar', async () => {
    mockGetSessionArchive.mockResolvedValue([sessionOn('d20', 20)])
    mockGetCalendarSessions.mockResolvedValue([
      { ...upcoming, id: 'past', startAt: new Date('2025-12-30T19:00:00Z') },
      upcoming,
    ])
    const { container } = render(await LatestLogList({ lang: 'en' }))
    const next = container.querySelector<HTMLElement>('.next-session')!

    expect(
      within(next).getByRole('heading', { level: 3, name: 'Next session' })
    ).toBeInTheDocument()
    expect(within(next).getByText('Workers in production')).toBeInTheDocument()
    expect(within(next).getByText('TUE 2026.01.06 19:00')).toHaveAttribute(
      'datetime',
      '2026-01-06T19:00:00+09:00'
    )
    expect(within(next).getByText('Room B201')).toBeInTheDocument()
    expect(within(next).getByText('Cloud')).toBeInTheDocument()
    // Its public page does not exist until it ends.
    expect(
      within(next)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
    ).toEqual(['/en/calendar'])
  })

  it('says so when no session is scheduled', async () => {
    mockGetSessionArchive.mockResolvedValue([sessionOn('d20', 20)])
    render(await LatestLogList({ lang: 'ko' }))

    expect(
      screen.getByText('예정된 세션이 없어요. 새 일정은 캘린더에 올라와요.')
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '캘린더 보기' })).toHaveAttribute(
      'href',
      '/ko/calendar'
    )
  })

  it('features the most recent of three projects', async () => {
    mockGetProjectShowcase.mockResolvedValue(
      [1, 5, 3, 9].map((month) => projectAt(`m${month}`, month))
    )
    const { container } = render(await FeaturedReleasesList({ lang: 'en' }))

    expect(container.querySelectorAll('li.release-item')).toHaveLength(3)
    expect(
      container.querySelector('li.release-item[data-featured]')?.textContent
    ).toContain('Project m9')
  })

  it('features the newest project that has a picture, ahead of newer ones', async () => {
    mockGetProjectShowcase.mockResolvedValue([
      projectAt('m9', 9),
      projectAt('m7', 7),
      { ...projectAt('m5', 5), mainImage: '/covers/m5.png' },
      { ...projectAt('m3', 3), mainImage: '/covers/m3.png' },
    ])
    render(await FeaturedReleasesList({ lang: 'en' }))

    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual(['Project m5', 'Project m9', 'Project m7'])
  })

  it('shows empty states on a database with nothing public', async () => {
    mockGetSessionArchive.mockResolvedValue([])
    mockGetProjectShowcase.mockResolvedValue([])
    render(
      <>
        {await LatestLogList({ lang: 'en' })}
        {await FeaturedReleasesList({ lang: 'en' })}
      </>
    )

    expect(screen.getByText('No public sessions yet')).toBeInTheDocument()
    expect(
      screen.getByText('Sessions appear here once they are published.')
    ).toBeInTheDocument()
    expect(screen.getByText('No public projects yet')).toBeInTheDocument()
    expect(
      screen.getByText('Projects appear here once they are published.')
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Follow on Instagram' })
    ).toHaveAttribute('href', 'https://www.instagram.com/gdg.yonseiuniv/')
  })
})
