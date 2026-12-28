import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import LocaleSwitch from '@/app/components/site/locale-switch'
import { carryQueryString } from '@/lib/site/carry-query'

/** Lays the page's sections out at the given tops, one after another. A
    section without a top is hidden, as on a page kept after navigating away. */
function layOut(html: string, tops: Array<number | undefined>) {
  const main = document.createElement('main')
  main.innerHTML = html
  document.body.append(main)
  main.querySelectorAll('section').forEach((section, index) => {
    vi.spyOn(section, 'getBoundingClientRect').mockReturnValue({
      top: tops[index] ?? 0,
      height: tops[index] === undefined ? 0 : 500,
    } as DOMRect)
  })
}

const LANDING = `
  <section data-scene="hero" aria-labelledby="hero-title"></section>
  <section data-scene="programs" aria-labelledby="programs-title"></section>
  <section data-scene="people" aria-labelledby="people-title"></section>
  <section data-scene="join" aria-labelledby="join-title"></section>`

function koreanLinkAfterIntent() {
  render(
    <LocaleSwitch
      lang="en"
      pathname="/en"
      label="Language"
      onIntent={carryQueryString}
    />
  )
  const korean = screen.getByRole('link', { name: /^KO\b/ })
  fireEvent.pointerOver(korean)
  return korean
}

describe('LocaleSwitch', () => {
  afterEach(() => {
    document.querySelectorAll('main').forEach((main) => main.remove())
    window.history.replaceState(null, '', '/')
  })

  it('names each option with its visible abbreviation (WCAG 2.5.3)', () => {
    render(<LocaleSwitch lang="en" pathname="/en/session" label="Language" />)

    // Voice-control users say what they see: "KO".
    expect(screen.getByRole('link', { name: /^KO\b/ })).toHaveAttribute(
      'href',
      '/ko/session'
    )
  })

  it('marks the current language', () => {
    render(<LocaleSwitch lang="ko" pathname="/ko" label="언어" />)
    expect(
      screen.getByText('KO', { exact: false }).closest('[aria-current]')
    ).toHaveAttribute('aria-current', 'true')
  })

  it('carries the current query string when a link is about to be used', () => {
    window.history.replaceState(null, '', '/en/session?category=hackathon')
    render(
      <LocaleSwitch
        lang="en"
        pathname="/en/session"
        label="Language"
        onIntent={carryQueryString}
      />
    )
    const korean = screen.getByRole('link', { name: /^KO\b/ })

    expect(korean).toHaveAttribute('href', '/ko/session')
    fireEvent.pointerOver(korean)
    expect(korean).toHaveAttribute('href', '/ko/session?category=hackathon')
  })

  it('keeps the landing section under the middle of the screen, and the query', () => {
    window.history.replaceState(null, '', '/en?utm_source=poster')
    layOut(LANDING, [-3000, -900, 100, innerHeight * 0.9])

    expect(koreanLinkAfterIntent()).toHaveAttribute(
      'href',
      '/ko?utm_source=poster#people-title'
    )
  })

  it('stays on the last section once the footer fills the screen', () => {
    layOut(LANDING, [-6000, -4000, -2000, -800])

    expect(koreanLinkAfterIntent()).toHaveAttribute('href', '/ko#join-title')
  })

  it('adds no hash in the hero, and drops one set further down', () => {
    layOut(LANDING, [0, 100, 2000, 3000])
    const korean = koreanLinkAfterIntent()
    expect(korean).toHaveAttribute('href', '/ko#programs-title')

    document
      .querySelectorAll<HTMLElement>('main section')
      .forEach((section, index) =>
        vi.spyOn(section, 'getBoundingClientRect').mockReturnValue({
          top: index * 2000,
          height: 500,
        } as DOMRect)
      )
    fireEvent.click(korean)
    expect(korean).toHaveAttribute('href', '/ko')
  })

  it('ignores the sections of a hidden previous page', () => {
    layOut(LANDING, [-3000, 100, 2000, 3000])
    layOut(LANDING, [])

    expect(koreanLinkAfterIntent()).toHaveAttribute(
      'href',
      '/ko#programs-title'
    )
  })

  it('leaves pages without landing sections alone', () => {
    layOut(LANDING, [])
    layOut('<section aria-labelledby="case-more"></section>', [10])

    expect(koreanLinkAfterIntent()).toHaveAttribute('href', '/ko')
  })
})
