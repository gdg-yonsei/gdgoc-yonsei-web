import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import DisconnectButton from '@/app/(admin)/admin/profile/mcp/disconnect-button'

it('shows an actionable error on a failed disconnect and allows retry', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const action = vi.fn(async () => ({ failed: true }))
  render(
    <DisconnectButton
      action={action}
      clientId="client-1"
      clientName="Test AI"
      identity="https://client.example"
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect: Test AI' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not disconnect this AI tool. Please try again.'
  )
  expect(
    screen.getByRole('button', { name: 'Disconnect: Test AI' })
  ).toBeEnabled()
  expect(action).toHaveBeenCalledTimes(1)
  // 이름은 클라이언트가 정하므로, 확인 창에는 코드를 받는 곳도 함께 나온다.
  expect(confirm).toHaveBeenCalledWith(
    expect.stringContaining('https://client.example')
  )
})
