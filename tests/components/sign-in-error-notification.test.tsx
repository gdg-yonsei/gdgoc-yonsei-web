import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { search } = vi.hoisted(() => ({ search: { value: '' } }))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search.value),
}))

import ErrorNotification from '@/app/(admin)/auth/sign-in/error-notification'

describe('sign-in error notification', () => {
  beforeEach(() => {
    search.value = ''
  })

  it('never shows text taken from the link', () => {
    search.value = new URLSearchParams({
      error:
        'Your account is locked. Confirm your identity at gdgoc-yonsei.example',
    }).toString()
    render(<ErrorNotification />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sign-in failed. Please try again.'
    )
    expect(screen.queryByText(/locked/)).toBeNull()
  })

  it.each([
    ['access_denied', 'Sign-in was cancelled.'],
    ['state_mismatch', 'The sign-in request expired. Please try again.'],
    ['github_start_failed', 'Unable to start GitHub login'],
    ['google_start_failed', 'Unable to start Google login'],
    [
      'too_many_requests',
      'Too many sign-in attempts. Please wait a moment and try again.',
    ],
  ])('shows a fixed message for %s', (code, message) => {
    search.value = `error=${code}`
    render(<ErrorNotification />)

    expect(screen.getByRole('alert')).toHaveTextContent(message)
  })

  it('stays empty without an error', () => {
    render(<ErrorNotification />)

    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  })
})
