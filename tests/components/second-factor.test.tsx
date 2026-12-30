import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  startPasskeyCheck: vi.fn(),
  finishPasskeyCheck: vi.fn(),
  submitCode: vi.fn(),
  startAuthentication: vi.fn(),
  startTotpSetupAction: vi.fn(),
  confirmTotpSetupAction: vi.fn(),
  disableTotpAction: vi.fn(),
  decide: vi.fn(),
  addPasskey: vi.fn(),
  deletePasskey: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock('@/app/(admin)/auth/second-factor/actions', () => ({
  startPasskeyCheck: mocks.startPasskeyCheck,
  finishPasskeyCheck: mocks.finishPasskeyCheck,
  submitCode: mocks.submitCode,
}))
vi.mock('@simplewebauthn/browser', () => ({
  startAuthentication: mocks.startAuthentication,
}))
vi.mock('@/app/(admin)/admin/profile/second-factor-actions', () => ({
  startTotpSetupAction: mocks.startTotpSetupAction,
  confirmTotpSetupAction: mocks.confirmTotpSetupAction,
  disableTotpAction: mocks.disableTotpAction,
}))
vi.mock('@/app/(admin)/admin/mcp/requests/actions', () => ({
  decideMcpRequestAction: mocks.decide,
}))
vi.mock('@/lib/auth-client', () => ({
  authClient: {
    passkey: {
      addPasskey: mocks.addPasskey,
      deletePasskey: mocks.deletePasskey,
    },
  },
}))
vi.mock('@/lib/hooks/use-armed', () => ({ useArmed: () => true }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}))

import DecisionForm from '@/app/(admin)/admin/mcp/requests/decision-form'
import SecondFactorManager from '@/app/(admin)/admin/profile/second-factor-manager'
import DataForm from '@/app/components/admin/data-form'
import { purposes } from '@/lib/server/second-factor/purpose'

const dialog = () => screen.getByRole('dialog', { name: 'Confirm this action' })

async function enterCode(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    within(dialog()).getByLabelText('Authenticator code or recovery code'),
    '123456'
  )
  await user.click(
    within(dialog()).getByRole('button', { name: 'Verify code' })
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.submitCode.mockResolvedValue('ok')
  vi.stubGlobal('alert', vi.fn())
})

describe('a form whose action needs a second factor', () => {
  // 확인을 마치기 전에는 서버가 같은 요청을 계속 거절한다.
  function renderForm() {
    const submissions: string[] = []
    render(
      <DataForm
        action={(_state, formData) => {
          submissions.push(formData.get('name') as string)
          return mocks.submitCode.mock.calls.length > 0
            ? { error: 'saved' }
            : { error: '', secondFactor: { purpose: 'the-purpose' } }
        }}
      >
        <input aria-label={'Name'} name={'name'} defaultValue={'Old'} />
        <button type={'submit'}>Save</button>
      </DataForm>
    )
    return submissions
  }

  it('asks, then sends the same values again', async () => {
    const user = userEvent.setup()
    const submissions = renderForm()
    await user.clear(screen.getByLabelText('Name'))
    await user.type(screen.getByLabelText('Name'), 'New')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await enterCode(user)

    await screen.findByText('saved')
    expect(mocks.submitCode).toHaveBeenCalledWith('the-purpose', '123456')
    expect(submissions).toEqual(['New', 'New'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sends nothing more when the dialog is closed, and can ask again', async () => {
    const user = userEvent.setup()
    const submissions = renderForm()
    await user.type(screen.getByLabelText('Name'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(submissions).toEqual(['Old!'])
    expect(screen.getByLabelText('Name')).toHaveValue('Old!')

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(dialog()).toBeVisible()
  })

  it('keeps the dialog open and says why a code was refused', async () => {
    const user = userEvent.setup()
    mocks.submitCode.mockResolvedValue('used')
    const submissions = renderForm()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await enterCode(user)

    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Wait for the next code'
    )
    expect(submissions).toHaveLength(1)
  })

  it('checks with a passkey, and reports a closed device window', async () => {
    const user = userEvent.setup()
    const submissions = renderForm()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    mocks.startPasskeyCheck.mockResolvedValue({ challenge: 'c' })
    mocks.startAuthentication.mockRejectedValueOnce(new Error('closed'))
    const usePasskey = () =>
      user.click(
        within(dialog()).getByRole('button', { name: 'Use a passkey' })
      )
    await usePasskey()
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Verification failed'
    )

    mocks.startAuthentication.mockResolvedValue({ id: 'key' })
    mocks.finishPasskeyCheck.mockResolvedValue('ok')
    await usePasskey()
    await waitFor(() => expect(submissions).toHaveLength(2))
    expect(mocks.finishPasskeyCheck).toHaveBeenCalledWith('the-purpose', {
      id: 'key',
    })
  })
})

describe('confirming an MCP request', () => {
  it('confirms again after the check, not rejects', async () => {
    const user = userEvent.setup()
    const decisions: unknown[] = []
    mocks.decide.mockImplementation((_state: unknown, formData: FormData) => {
      decisions.push(formData.get('decision'))
      return decisions.length === 1
        ? { error: '', secondFactor: { purpose: 'the-purpose' } }
        : { error: 'done' }
    })
    render(
      <DecisionForm
        requestId={'r'}
        shown={'s'}
        destructive={true}
        label={'x'}
      />
    )
    await user.click(screen.getByRole('button', { name: /^Confirm: x/ }))
    await screen.findByRole('dialog')
    await enterCode(user)

    await screen.findByText('done')
    expect(decisions).toEqual(['confirm', 'confirm'])
  })
})

describe('passkeys and authenticator app in the profile', () => {
  const key = (id: string, usable = true) => ({
    id,
    name: `Key ${id}`,
    registered: 'Jan 1',
    usable,
  })

  it('sets up an authenticator app and shows the recovery codes', async () => {
    const user = userEvent.setup()
    mocks.startTotpSetupAction.mockResolvedValue({
      ok: true,
      data: { secret: 'SECRETKEY', uri: 'otpauth://totp/a' },
    })
    mocks.confirmTotpSetupAction
      .mockResolvedValueOnce({ ok: false, message: 'Not correct' })
      .mockResolvedValueOnce({
        ok: true,
        data: { recoveryCodes: ['aaaa-bbbb'] },
      })
    render(
      <SecondFactorManager
        isSuperAdmin={false}
        passkeys={[]}
        totpSince={null}
      />
    )
    await user.click(
      screen.getByRole('button', { name: 'Set up authenticator app' })
    )
    expect(await screen.findByText('SECRETKEY')).toBeVisible()
    await user.type(screen.getByLabelText('6-digit code'), '000000')
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not correct')
    await user.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(await screen.findByText('aaaa-bbbb')).toBeVisible()
    expect(screen.queryByText('SECRETKEY')).toBeNull()
  })

  it('asks a super admin before adding or deleting a passkey', async () => {
    const user = userEvent.setup()
    mocks.deletePasskey.mockResolvedValue({ error: null })
    mocks.addPasskey.mockResolvedValue({ error: null })
    render(
      <SecondFactorManager
        isSuperAdmin={true}
        passkeys={[key('1'), key('2')]}
        totpSince={null}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Delete: Key 1' }))
    expect(mocks.deletePasskey).not.toHaveBeenCalled()
    await enterCode(user)
    await waitFor(() =>
      expect(mocks.deletePasskey).toHaveBeenCalledWith({ id: '1' })
    )
    expect(mocks.submitCode).toHaveBeenLastCalledWith(
      purposes.deletePasskey('1'),
      '123456'
    )

    await user.click(screen.getByRole('button', { name: 'Register Passkey' }))
    expect(mocks.addPasskey).not.toHaveBeenCalled()
    await enterCode(user)
    await waitFor(() => expect(mocks.addPasskey).toHaveBeenCalled())
  })

  it('does not offer to remove the last method of a super admin', () => {
    render(
      <SecondFactorManager
        isSuperAdmin={true}
        passkeys={[key('1')]}
        totpSince={null}
      />
    )
    expect(screen.getByRole('button', { name: 'Delete: Key 1' })).toBeDisabled()
  })

  it('does not count a passkey that cannot verify the person', () => {
    render(
      <SecondFactorManager
        isSuperAdmin={true}
        passkeys={[key('1'), key('2', false)]}
        totpSince={null}
      />
    )
    expect(screen.getByRole('button', { name: 'Delete: Key 1' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete: Key 2' })).toBeEnabled()
  })

  it('deletes a passkey of anyone else right away', async () => {
    const user = userEvent.setup()
    mocks.deletePasskey.mockResolvedValue({ error: null })
    render(
      <SecondFactorManager
        isSuperAdmin={false}
        passkeys={[key('1')]}
        totpSince={null}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Delete: Key 1' }))
    expect(mocks.deletePasskey).toHaveBeenCalledWith({ id: '1' })
  })
})
