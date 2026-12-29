import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import Hero, { HeroMetaList } from '@/app/(home)/[lang]/_components/home/hero'

describe('Hero', () => {
  it('names the page after the chapter and leads to joining, then projects', () => {
    render(<Hero lang="en" />)

    expect(
      screen.getByRole('heading', { level: 1, name: 'GDGoC Yonsei' })
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')])
    ).toEqual([
      ['How to join', '#join-title'],
      ['See projects', '/en/project'],
    ])
  })

  it('sets each word of the title apart, so the pair can part with the brackets', () => {
    render(<Hero lang="en" />)
    const title = screen.getByRole('heading', { level: 1 })

    expect(
      [...title.querySelectorAll('.hero-word')].map((word) => word.textContent)
    ).toEqual(['GDGoC', 'Yonsei'])
    expect(title).toHaveAccessibleName('GDGoC Yonsei')
  })

  it('uses Korean copy and routes on /ko', () => {
    render(<Hero lang="ko" />)

    expect(screen.getByRole('link', { name: '함께하기' })).toHaveAttribute(
      'href',
      '#join-title'
    )
    expect(screen.getByRole('link', { name: '프로젝트 보기' })).toHaveAttribute(
      'href',
      '/ko/project'
    )
    expect(
      screen.getByText('매주 기술 발표 · 화 19:00 · 멤버 전용')
    ).toBeInTheDocument()
  })

  it('keeps the bracket artwork out of the accessibility tree', () => {
    const { container } = render(<Hero lang="en" />)
    const posters = container.querySelectorAll('[data-bracket] .bracket-poster')

    expect(posters).toHaveLength(2)
    posters.forEach((poster) =>
      expect(poster).toHaveAttribute('aria-hidden', 'true')
    )
    expect(container.querySelector('canvas')).toHaveAttribute(
      'aria-hidden',
      'true'
    )
  })
})

describe('HeroMetaList', () => {
  it('prints live counts once they arrive', () => {
    render(
      <HeroMetaList
        lang="en"
        counts={{ sessions: 23, projects: 1, generations: 2 }}
      />
    )
    const strip = screen.getByRole('list', { name: 'At a glance' })

    expect(
      within(strip)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual([
      '23 sessions',
      '1 project',
      '2 cohorts',
      'Members-only tech talks · Tuesdays 19:00 KST',
    ])
  })

  it('leaves the cohort count out while there is only one', () => {
    render(
      <HeroMetaList
        lang="ko"
        counts={{ sessions: 66, projects: 8, generations: 1 }}
      />
    )

    expect(
      screen.getAllByRole('listitem').map((item) => item.textContent)
    ).toEqual([
      '세션 66개',
      '프로젝트 8개',
      '매주 기술 발표 · 화 19:00 · 멤버 전용',
    ])
  })

  it('holds fixed-width placeholders while counts load', () => {
    render(<HeroMetaList lang="ko" />)
    const strip = screen.getByRole('list', { name: '한눈에 보기' })

    expect(within(strip).getAllByRole('listitem')).toHaveLength(1)
    expect(
      within(strip).getByText('매주 기술 발표 · 화 19:00 · 멤버 전용')
    ).toBeInTheDocument()
    expect(strip.querySelectorAll('.hero-meta-skeleton')).toHaveLength(3)
  })
})
