import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'

const { consent } = vi.hoisted(() => ({ consent: vi.fn() }))

vi.mock('@/lib/auth-client', () => ({
  authClient: { oauth2: { consent } },
}))

import ConsentForm from '@/app/(admin)/auth/mcp-consent/consent-form'

const assign = vi.fn()

function renderForm(props: Partial<ComponentProps<typeof ConsentForm>> = {}) {
  return render(
    <ConsentForm
      locale={'en'}
      clientName={'Claude'}
      destination={{ kind: 'website', address: 'https://claude.ai' }}
      metadataHost={null}
      requestedScopes={['offline_access', 'gyms:read', 'gyms:write']}
      selectableScopes={['gyms:read', 'gyms:write']}
      {...props}
    />
  )
}

/** 화면이 보이고 포커스된 채로 Allow가 켜질 만큼 시간이 지나게 한다. */
function waitUntilArmed() {
  act(() => {
    vi.advanceTimersByTime(1000)
  })
}

describe('MCP consent form', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    consent.mockReset()
    assign.mockReset()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const user = () =>
    userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) })

  it('offers only the requested scopes the role can use', () => {
    renderForm({
      requestedScopes: [
        'offline_access',
        'gyms:read',
        'gyms:write',
        'gyms:admin',
      ],
    })

    expect(screen.getByRole('checkbox', { name: /gyms:read/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /gyms:write/ })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /gyms:admin/ })).toBeNull()
  })

  it('shows the name as an unverified claim next to the real redirect target', () => {
    renderForm()

    expect(
      screen.getByRole('heading', { name: 'Connect an app to GYMS' })
    ).toBeInTheDocument()
    expect(screen.getByText('The app calls itself')).toBeInTheDocument()
    expect(screen.getByText('Claude')).toBeInTheDocument()
    expect(screen.getByText(/has not verified this name/)).toBeInTheDocument()
    expect(screen.getByText('https://claude.ai')).toBeInTheDocument()
    expect(screen.getByText(/registered itself/)).toBeInTheDocument()
  })

  it('shows the metadata document host for a CIMD client', () => {
    renderForm({ metadataHost: 'client.example' })

    expect(screen.getByText('client.example')).toBeInTheDocument()
    expect(screen.queryByText(/registered itself/)).toBeNull()
  })

  it('does not present custom-scheme or loopback redirects as websites', () => {
    const { unmount } = renderForm({
      destination: { kind: 'app', address: 'web+evil:' },
    })
    expect(
      screen.getByText('The app on this device that opens web+evil: links')
    ).toBeInTheDocument()
    expect(screen.getByText(/not a website/)).toBeInTheDocument()
    unmount()

    renderForm({
      destination: { kind: 'device', address: 'http://localhost:51000' },
    })
    expect(
      screen.getByText('An app on this device (http://localhost:51000)')
    ).toBeInTheDocument()
  })

  it('leaves gyms:admin unticked until the member ticks it', async () => {
    consent.mockResolvedValue({
      data: { redirect_uri: 'https://claude.ai/cb?code=1' },
      error: null,
    })
    renderForm({
      requestedScopes: [
        'offline_access',
        'gyms:read',
        'gyms:write',
        'gyms:admin',
      ],
      selectableScopes: ['gyms:read', 'gyms:write', 'gyms:admin'],
    })
    waitUntilArmed()

    expect(screen.getByRole('checkbox', { name: /gyms:read/ })).toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: /gyms:admin/ })
    ).not.toBeChecked()

    await user().click(screen.getByRole('button', { name: 'Allow' }))
    expect(consent).toHaveBeenCalledWith({
      accept: true,
      scope: 'gyms:read gyms:write offline_access',
    })
  })

  it('ignores Allow until the page has been visible and focused for a moment', async () => {
    consent.mockResolvedValue({
      data: { redirect_uri: 'https://claude.ai/cb?code=1' },
      error: null,
    })
    renderForm()
    const allow = screen.getByRole('button', { name: 'Allow' })

    // 페이지가 뜨자마자 떨어지는 두 번째 클릭(더블클릭재킹)은 무시된다.
    expect(allow).toHaveAttribute('aria-disabled', 'true')
    await user().click(allow)
    expect(consent).not.toHaveBeenCalled()

    waitUntilArmed()
    expect(allow).toHaveAttribute('aria-disabled', 'false')
    await user().click(allow)
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it('starts the wait over when the window loses and regains focus', async () => {
    renderForm()
    const allow = screen.getByRole('button', { name: 'Allow' })
    waitUntilArmed()
    expect(allow).toHaveAttribute('aria-disabled', 'false')

    fireEvent.blur(window)
    expect(allow).toHaveAttribute('aria-disabled', 'true')
    waitUntilArmed()

    // 위를 덮은 창이 닫히며 떨어지는 클릭은 포커스를 먼저 옮기므로 기다림이 다시 시작된다.
    fireEvent.focus(window)
    expect(allow).toHaveAttribute('aria-disabled', 'true')
    await user().click(allow)
    expect(consent).not.toHaveBeenCalled()
    waitUntilArmed()
    expect(allow).toHaveAttribute('aria-disabled', 'false')
  })

  // 앱 안의 브라우저에는 포커스를 알리지 않는 것이 있다. 그래도 Allow가 켜져야 한다.
  it('arms even when the browser never reports focus', () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    renderForm()
    waitUntilArmed()
    expect(screen.getByRole('button', { name: 'Allow' })).toHaveAttribute(
      'aria-disabled',
      'false'
    )
    hasFocus.mockRestore()
  })

  it('approves the selected scopes with the keyboard and keeps offline_access', async () => {
    consent.mockResolvedValue({
      data: { redirect_uri: 'https://claude.ai/cb?code=1' },
      error: null,
    })
    renderForm()
    waitUntilArmed()
    const keyboard = user()

    await keyboard.click(screen.getByRole('checkbox', { name: /gyms:write/ }))
    // 켜지기 전에도 Tab으로 닿을 수 있어야 한다(aria-disabled라 포커스 순서에 남는다).
    screen.getByRole('button', { name: 'Allow' }).focus()
    await keyboard.keyboard('{Enter}')

    vi.useRealTimers()
    await waitFor(() => {
      expect(consent).toHaveBeenCalledWith({
        accept: true,
        scope: 'gyms:read offline_access',
      })
      expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?code=1')
    })
  })

  it('denies the request without waiting', async () => {
    consent.mockResolvedValue({
      data: { redirect_uri: 'https://claude.ai/cb?error=access_denied' },
      error: null,
    })
    renderForm({
      requestedScopes: ['gyms:read'],
      selectableScopes: ['gyms:read'],
    })

    await user().click(screen.getByRole('button', { name: 'Deny' }))

    vi.useRealTimers()
    await waitFor(() => {
      expect(consent).toHaveBeenCalledWith({ accept: false })
      expect(assign).toHaveBeenCalledWith(
        'https://claude.ai/cb?error=access_denied'
      )
    })
  })

  it('cannot approve with no scope selected', async () => {
    renderForm({
      requestedScopes: ['gyms:read'],
      selectableScopes: ['gyms:read'],
    })
    waitUntilArmed()
    await user().click(screen.getByRole('checkbox', { name: /gyms:read/ }))
    expect(screen.getByRole('button', { name: 'Allow' })).toBeDisabled()
  })

  it('renders Korean copy for the Korean locale', () => {
    renderForm({ locale: 'ko' })

    expect(
      screen.getByRole('heading', { name: '앱을 GYMS에 연결' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '허용' })).toBeInTheDocument()
    expect(
      screen.getByText(/GYMS가 확인한 이름이 아닙니다/)
    ).toBeInTheDocument()
  })
})
