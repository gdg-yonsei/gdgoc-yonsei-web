import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

const { mockGetGenerationSummaries, mockGetMembersByGeneration } = vi.hoisted(
  () => ({
    mockGetGenerationSummaries: vi.fn(),
    mockGetMembersByGeneration: vi.fn(),
  })
)

vi.mock('@/lib/server/queries/public/generations', () => ({
  getGenerationSummaries: mockGetGenerationSummaries,
}))
vi.mock('@/lib/server/queries/public/members', () => ({
  getMembersByGeneration: mockGetMembersByGeneration,
}))

import People, {
  PeopleSummary,
} from '@/app/(home)/[lang]/_components/home/people'

const USERS = {
  a: {
    firstName: 'Minji',
    lastName: 'Kim',
    firstNameKo: '민지',
    lastNameKo: '김',
  },
  b: { firstName: 'Jun', lastName: 'Lee', firstNameKo: '준', lastNameKo: '이' },
  c: {
    firstName: 'Sora',
    lastName: 'Park',
    firstNameKo: null,
    lastNameKo: null,
  },
}

const part = (id: number, name: string, users: Array<keyof typeof USERS>) => ({
  id,
  name,
  usersToParts: users.map((userId) => ({
    userId,
    user: {
      ...USERS[userId],
      id: userId,
      name: userId,
      email: `${userId}@example.com`,
      image:
        userId === 'a' ? 'https://avatars.githubusercontent.com/u/1?v=4' : null,
      githubId: 'contact-github',
      instagramId: 'contact-instagram',
      linkedInId: 'contact-linkedin',
      isForeigner: false,
    },
  })),
})

describe('People', () => {
  beforeEach(() => {
    mockGetGenerationSummaries.mockResolvedValue([
      { id: 1, name: '24-25', startDate: '2024-09-01' },
      { id: 2, name: '25-26', startDate: '2025-09-01' },
      { id: 3, name: '26-27', startDate: '2026-09-01' },
    ])
    mockGetMembersByGeneration.mockImplementation(async (name: string) => ({
      name,
      parts:
        name === '26-27'
          ? [part(9, 'Cloud', [])]
          : [
              part(1, 'Organizer', ['a']),
              part(2, 'Cloud', ['a', 'b', 'c']),
              part(3, 'DevRel', []),
            ],
    }))
  })

  it('counts each member of the newest cohort with members once', async () => {
    render(await PeopleSummary({ lang: 'en' }))

    expect(
      screen.getByText('3 members in the 25-26 cohort')
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual(['Organizer 1 member', 'Cloud 3 members'])
    expect(
      screen.getByRole('link', { name: 'Meet the members' })
    ).toHaveAttribute('href', '/en/member/25-26')
  })

  it('speaks Korean on /ko', async () => {
    render(await PeopleSummary({ lang: 'ko' }))

    expect(screen.getByText('25-26 기수 멤버 3명')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '구성원 보기' })).toHaveAttribute(
      'href',
      '/ko/member/25-26'
    )
  })

  it('shows the name and photo of everyone in a part, and no contacts', async () => {
    const { container } = render(await PeopleSummary({ lang: 'ko' }))
    const cloud = screen
      .getByRole('heading', { name: 'Cloud 3명' })
      .closest('li')!

    expect(
      within(cloud)
        .getAllByRole('listitem')
        .map((item) => item.lastChild?.textContent)
    ).toEqual(['김민지', '이준', expect.stringContaining('Sora')])
    // One photo per listing; the others show their initials.
    expect(container.querySelectorAll('.member-avatar img')).toHaveLength(2)
    expect(container.innerHTML).not.toMatch(/@example\.com|contact-/)
  })

  it('leaves the college and department out of a school account name', async () => {
    const cohort = part(1, 'Cloud', ['c'])
    Object.assign(cohort.usersToParts[0]!.user, {
      name: '박소라(공과대학 컴퓨터과학과)',
      firstName: null,
      lastName: null,
    })
    mockGetMembersByGeneration.mockResolvedValue({
      name: '26-27',
      parts: [cohort],
    })
    render(await PeopleSummary({ lang: 'ko' }))

    expect(screen.getByText('박소라')).toBeInTheDocument()
    expect(screen.queryByText(/공과대학/)).not.toBeInTheDocument()
  })

  it('keeps a space between a part and its count in the server HTML', async () => {
    const html = renderToString(await PeopleSummary({ lang: 'ko' }))

    // A comment between them would make "ML/AI 1" and "7명" read as "ML/AI 17명".
    expect(html).toContain('Cloud <span>3명</span>')
  })

  it('still leads to the directory without members', async () => {
    mockGetMembersByGeneration.mockResolvedValue(undefined)
    render(await PeopleSummary({ lang: 'ko' }))

    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '구성원 보기' })).toHaveAttribute(
      'href',
      '/ko/member'
    )
  })

  it('shows its heading before the members arrive', () => {
    mockGetGenerationSummaries.mockReturnValue(new Promise(() => {}))

    expect(renderToString(<People lang="en" />)).toContain('id="people-title"')
  })
})
