import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const route = vi.hoisted(() => ({ pathname: '' }))

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
}))

import HeaderNavigation from '@/app/components/header/navigation'
import {
  getHeaderNavigationCopy,
  getHeaderNavigationLinks,
} from '@/app/components/header/navigation-links'

const renderNavigation = () =>
  render(
    <HeaderNavigation
      lang="en"
      links={getHeaderNavigationLinks('en')}
      copy={getHeaderNavigationCopy('en')}
    />
  )

describe('HeaderNavigation', () => {
  beforeEach(() => {
    route.pathname = '/en/session/25-26'
  })

  it('marks the current section and keeps the order', () => {
    renderNavigation()
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' })
    const names = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent)

    expect(names).toEqual([
      'Sessions',
      'Projects',
      'Calendar',
      'Members',
      'Join',
    ])
    expect(within(nav).getByRole('link', { name: 'Sessions' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(
      within(nav).getByRole('link', { name: 'Projects' })
    ).not.toHaveAttribute('aria-current')
  })

  it('sends people to the join section, and never calls it the current page', () => {
    route.pathname = '/en'
    renderNavigation()

    for (const name of [
      'Primary navigation',
      'Mobile primary navigation',
    ] as const) {
      const join = within(
        screen.getByRole('navigation', { name, hidden: true })
      ).getByRole('link', { name: 'Join', hidden: true })
      expect(join).toHaveAttribute('href', '/en#join-title')
      expect(join).not.toHaveAttribute('aria-current')
    }
  })

  it('ends the mobile menu with the join link, without numbering the links', () => {
    renderNavigation()
    const menu = screen.getByRole('navigation', {
      name: 'Mobile primary navigation',
      hidden: true,
    })

    expect(
      within(menu)
        .getAllByRole('link', { hidden: true })
        .map((link) => link.textContent)
    ).toEqual(['Sessions', 'Projects', 'Calendar', 'Members', 'Join'])
  })

  it('switches language without losing the page', () => {
    renderNavigation()
    const [group] = screen.getAllByRole('group', { name: 'Language' })

    expect(
      within(group!).getByRole('link', { name: /한국어/ })
    ).toHaveAttribute('href', '/ko/session/25-26')
  })

  it('lets the browser open and close the menu before scripts run', () => {
    renderNavigation()
    const trigger = screen.getByRole('button', { name: 'Open navigation menu' })
    const close = screen.getByRole('button', {
      name: 'Close navigation menu',
      hidden: true,
    })

    expect(trigger).toHaveAttribute('command', 'show-modal')
    expect(trigger).toHaveAttribute('commandfor', 'mobile-primary-navigation')
    expect(close).toHaveAttribute('command', 'close')
    expect(close).toHaveAttribute('commandfor', 'mobile-primary-navigation')
  })

  it.each(['Calendar', 'Join'])(
    'closes the menu when %s is chosen',
    async (name) => {
      const user = userEvent.setup()
      renderNavigation()
      const trigger = screen.getByRole('button', {
        name: 'Open navigation menu',
      })

      await user.click(trigger)
      expect(trigger).toHaveAttribute('aria-expanded', 'true')

      const dialog = screen.getByRole('dialog', { name: 'Menu' })
      expect(
        within(dialog).getByRole('button', { name: 'Close navigation menu' })
      ).toBeInTheDocument()

      await user.click(within(dialog).getByRole('link', { name }))
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
    }
  )
})
