import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server'

const { decide } = vi.hoisted(() => ({ decide: vi.fn() }))
vi.mock('@/app/(admin)/admin/mcp/requests/actions', () => ({
  decideMcpRequestAction: decide,
}))

import DecisionForm from '@/app/(admin)/admin/mcp/requests/decision-form'

const show = (shown: string | null) =>
  render(
    <DecisionForm
      requestId={'request-1'}
      shown={shown}
      destructive
      label={'Delete part, Web'}
    />
  )

const wait = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })

describe('MCP request decision form', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    decide.mockReset().mockResolvedValue({ error: '' })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // 다른 창을 두 번 누르게 하고 그 사이에 창을 닫으면, 두 번째 클릭이 밑에 있던 확정 버튼에 떨어진다.
  it('ignores a click that lands right after the page appears or gets focus', async () => {
    show('fingerprint')
    const confirm = screen.getByRole('button', { name: /^Confirm/ })

    fireEvent.click(confirm)
    wait(1000)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    fireEvent.click(confirm)
    expect(decide).not.toHaveBeenCalled()

    wait(1000)
    fireEvent.click(confirm)
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1))
    const sent = decide.mock.calls[0]![1] as FormData
    expect(Object.fromEntries(sent)).toEqual({
      requestId: 'request-1',
      shown: 'fingerprint',
      decision: 'confirm',
    })
  })

  // 이 폼은 스크립트가 붙기 전에도 제출된다. 그때는 위의 대기가 걸리지 않는다.
  it('cannot confirm before the page has hydrated', () => {
    const html = renderToString(
      <DecisionForm
        requestId={'request-1'}
        shown={'fingerprint'}
        destructive
        label={'Delete part, Web'}
      />
    )
    const page = document.createElement('div')
    page.innerHTML = html
    expect(page.querySelector('button[value="confirm"]')).toBeDisabled()
    expect(page.querySelector('button[value="reject"]')).toBeEnabled()
  })

  it('can reject at once, and offers only that when the request cannot run', async () => {
    show(null)
    expect(screen.queryByRole('button', { name: /^Confirm/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^Reject/ }))
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(1))
  })
})
