import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const { mockGetSessionArchive } = vi.hoisted(() => ({
  mockGetSessionArchive: vi.fn(),
}))

vi.mock('@/lib/server/queries/public/sessions', () => ({
  getSessionArchive: mockGetSessionArchive,
}))
vi.mock('@/lib/server/cache/session-visibility', () => ({
  getCachedSessionVisibilityBucket: vi.fn(
    async () => '2026-01-01T00:00:00.000Z'
  ),
}))

import {
  CategorySessionsLink,
  PartSessionsLink,
} from '@/app/(home)/[lang]/_components/home/session-links'

describe('links into the session archive', () => {
  beforeEach(() => {
    mockGetSessionArchive.mockResolvedValue([
      { category: 'tech_talk', partName: 'Organizer' },
      { category: 'part_session', partName: 'UX/UI' },
      { category: 'part_session', partName: 'Cloud' },
    ])
  })

  it('opens the sessions of a category', async () => {
    render(
      await CategorySessionsLink({
        lang: 'en',
        category: 'tech_talk',
        children: 'See T19 sessions',
      })
    )

    expect(
      screen.getByRole('link', { name: 'See T19 sessions' })
    ).toHaveAttribute('href', '/en/session?category=tech_talk')
  })

  it('shows no link to a category without public sessions', async () => {
    expect(
      await CategorySessionsLink({
        lang: 'ko',
        category: 'demo_day',
        children: '데모데이 기록 보기',
      })
    ).toBeNull()
  })

  it('links a part by the name its sessions are stored under', async () => {
    render(await PartSessionsLink({ lang: 'ko', part: 'UI/UX' }))

    expect(screen.getByRole('link', { name: 'UI/UX 세션' })).toHaveAttribute(
      'href',
      '/ko/session?part=UX%2FUI'
    )
  })

  it('finds a part stored under its full name', async () => {
    mockGetSessionArchive.mockResolvedValue([
      { category: 'part_session', partName: 'Developer Relations' },
    ])
    render(
      await PartSessionsLink({
        lang: 'en',
        part: 'DevRel',
        fullName: 'Developer Relations',
      })
    )

    expect(
      screen.getByRole('link', { name: 'DevRel sessions' })
    ).toHaveAttribute('href', '/en/session?part=Developer%20Relations')
  })

  it('shows no link for a part without public sessions', async () => {
    expect(await PartSessionsLink({ lang: 'en', part: 'DevRel' })).toBeNull()
  })
})
