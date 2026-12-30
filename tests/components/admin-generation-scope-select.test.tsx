import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createStore, Provider } from 'jotai'
import AdminGenerationScopeSelect from '@/app/components/admin/admin-generation-scope-select'
import { hasUnsavedInputState } from '@/lib/admin/atoms'

const { setScope } = vi.hoisted(() => ({ setScope: vi.fn(async () => {}) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/components/admin/admin-generation-scope-actions', () => ({
  setAdminGenerationScopeAction: setScope,
}))

function setup(hasUnsavedInput: boolean) {
  const store = createStore()
  store.set(hasUnsavedInputState, hasUnsavedInput)
  render(
    <Provider store={store}>
      <AdminGenerationScopeSelect
        canAccessAll
        label="Generation"
        allGenerationsLabel="All"
        pendingLabel="Refreshing"
        selectedValue="11"
        options={[
          { id: 11, name: '11th' },
          { id: 10, name: '10th' },
        ]}
      />
    </Provider>
  )
  return screen.getByRole('combobox', { name: 'Generation' })
}

beforeEach(() => vi.clearAllMocks())

describe('AdminGenerationScopeSelect', () => {
  it('asks before all generations replace a form with unsaved input', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const select = setup(true)

    await userEvent.selectOptions(select, 'All')
    expect(confirm).toHaveBeenCalledOnce()
    expect(select).toHaveValue('11')
    expect(setScope).not.toHaveBeenCalled()

    // 다른 기수로 바꾸면 입력이 남으므로 묻지 않는다.
    await userEvent.selectOptions(select, '10th')
    await waitFor(() => expect(setScope).toHaveBeenCalledWith('10'))
    expect(confirm).toHaveBeenCalledOnce()
  })

  it('does not ask when nothing would be lost', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    await userEvent.selectOptions(setup(false), 'All')
    await waitFor(() => expect(setScope).toHaveBeenCalledWith('all'))
    expect(confirm).not.toHaveBeenCalled()
  })
})
