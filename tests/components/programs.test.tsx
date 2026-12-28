import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

// The link reads the archive on the server; session-links.test.tsx covers it.
vi.mock('@/app/(home)/[lang]/_components/home/session-links', () => ({
  CategorySessionsLink: ({
    category,
    children,
  }: {
    category: string
    children: string
  }) => <a href={`#${category}`}>{children}</a>,
}))

import Programs from '@/app/(home)/[lang]/_components/home/programs'

describe('Programs', () => {
  it('lists the six programs in order with their descriptions', () => {
    render(<Programs lang="en" />)

    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual([
      'T19',
      'Part Sessions',
      'oTP & Demo Day',
      'Solution Challenge',
      'Yonsei × Korea Demo Day',
      'The Bridge Hackathon',
    ])
    expect(screen.getByText(/Tech at 19:00/)).toBeInTheDocument()
  })

  it('keeps every program in the sticky stack', () => {
    const { container } = render(<Programs lang="en" />)

    expect(container.querySelectorAll('.program-card')).toHaveLength(6)
    // `data-long` once let the Solution Challenge card scroll out of it.
    expect(container.querySelectorAll('[data-long]')).toHaveLength(0)
  })

  it('ends each card with one link to its own records', () => {
    render(<Programs lang="en" />)

    expect(
      screen
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')])
    ).toEqual([
      ['See T19 sessions', '#tech_talk'],
      ['See part sessions', '#part_session'],
      ['See projects', '/en/project'],
      [
        'See the 2023 results',
        expect.stringMatching(/^https:\/\/sites\.google\.com\/.*2023-top-100/),
      ],
      ['See Demo Day records', '#demo_day'],
      ['See hackathon records', '#hackathon'],
    ])
  })

  it('pictures the joint programs by their hosts', () => {
    render(<Programs lang="ko" />)

    expect(
      screen.getByRole('img', { name: '연세대학교 엠블럼' })
    ).toHaveAttribute('src', '/logos/yonsei-university.svg')
    expect(
      screen.getByRole('img', { name: '고려대학교 엠블럼' })
    ).toHaveAttribute('src', '/logos/korea-university.svg')
    expect(
      screen.getByRole('img', { name: '깃대에 교차해 걸린 태극기와 일장기' })
    ).toBeInTheDocument()
  })

  it('draws the Solution Challenge funnel as an ordered list', () => {
    render(<Programs lang="ko" />)
    const funnel = screen.getByRole('figure', {
      name: 'Solution Challenge 2023',
    })

    expect(
      within(funnel)
        .getAllByRole('listitem')
        .map((step) => step.textContent)
    ).toEqual(['3Top 100 선정', '1Top 10 파이널리스트'])
  })
})
