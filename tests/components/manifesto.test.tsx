import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import Manifesto from '@/app/(home)/[lang]/_components/home/manifesto'
import { landingCopy } from '@/lib/contents/site-copy'

describe('Manifesto', () => {
  it('reads as one statement, with the GDG aside', () => {
    const { container } = render(<Manifesto lang="en" />)
    const section = screen.getByRole('region', {
      name: 'What is GDGoC Yonsei?',
    })

    expect(
      container.querySelector('.manifesto-statement')?.textContent?.trim()
    ).toBe(landingCopy.en.manifesto.statement)
    expect(
      within(section).getByRole('complementary', {
        name: 'What is GDG on Campus?',
      })
    ).toBeInTheDocument()
    expect(
      within(section).getByRole('link', { name: /The official GDG chapter/ })
    ).toHaveAttribute('rel', 'noreferrer noopener')
  })

  it('backs the statement with three plain facts, without icon cards', () => {
    const { container } = render(<Manifesto lang="ko" />)
    const items = screen.getAllByRole('listitem')

    expect(items.map((item) => item.firstChild?.textContent)).toEqual([
      '매주 화요일 19:00',
      '여섯 파트',
      'Solution Challenge 2023',
    ])
    expect(container.querySelectorAll('.facts svg')).toHaveLength(0)
  })
})
