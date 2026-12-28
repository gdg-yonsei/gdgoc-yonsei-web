import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// The link reads the archive on the server; session-links.test.tsx covers it.
vi.mock('@/app/(home)/[lang]/_components/home/session-links', () => ({
  PartSessionsLink: ({
    part,
    fullName,
  }: {
    part: string
    fullName?: string
  }) => <a href={`#${part}`}>{fullName ?? part}</a>,
}))

import Parts from '@/app/(home)/[lang]/_components/home/parts'

describe('Parts', () => {
  it('describes all six parts and asks for the sessions of each', () => {
    render(<Parts lang="en" />)
    const items = screen.getAllByRole('listitem')

    expect(items).toHaveLength(6)
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(
      [
        'Front-End',
        'Back-End',
        'ML/AI',
        'Cloud',
        'UI/UX',
        'Developer Relations',
      ]
    )
    expect(
      screen.getByText(/servers and infrastructure behind a service/)
    ).toBeInTheDocument()
    for (const item of items) {
      expect(item.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
  })

  it('spells DevRel out, with the short name beside it', () => {
    render(<Parts lang="ko" />)

    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual([
      'Front-End',
      'Back-End',
      'ML/AI',
      'Cloud',
      'UI/UX',
      'Developer Relations DevRel',
    ])
  })

  it('gives the curve glyph a dot to ride its path', () => {
    const { container } = render(<Parts lang="en" />)
    const curve = container.querySelector('.pg-draw')?.closest('svg')

    expect(curve?.querySelectorAll('.pg-rider')).toHaveLength(1)
    expect(container.querySelectorAll('.pg-rider')).toHaveLength(1)
  })

  it('colours each module with its part hue', () => {
    render(<Parts lang="ko" />)

    expect(
      screen.getAllByRole('listitem').map((item) => item.dataset.hue)
    ).toEqual(['blue', 'green', 'yellow', 'sky', 'pink', 'red'])
  })
})
