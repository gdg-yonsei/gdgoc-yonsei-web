import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ParticipantsField from '@/app/components/admin/record-form/participants-field'

const member = (
  id: string,
  [firstName, lastName]: [string, string],
  [firstNameKo, lastNameKo]: [string, string],
  memberships: [number, string][]
) => ({
  id,
  name: firstName.toLowerCase(),
  firstName,
  lastName,
  firstNameKo,
  lastNameKo,
  isForeigner: false,
  memberships: memberships.map(([generationId, part]) => ({
    generationId,
    generation: `${generationId}th`,
    part,
  })),
})

const members = [
  member('m1', ['Alice', 'Kim'], ['앨리스', '김'], [[11, 'Frontend']]),
  member(
    'm2',
    ['Bob', 'Park'],
    ['밥', '박'],
    [
      [11, 'Backend'],
      [10, 'AI'],
    ]
  ),
  member('m3', ['Carol', 'Lee'], ['캐럴', '이'], [[10, 'AI']]),
]

function setup(props: Partial<Parameters<typeof ParticipantsField>[0]> = {}) {
  const { container, rerender } = render(
    <ParticipantsField
      name="participants"
      label="Participants"
      members={members}
      defaultValue={[]}
      {...props}
    />
  )
  const input = container.querySelector<HTMLInputElement>(
    'input[name="participants"]'
  )!
  return {
    user: userEvent.setup(),
    ids: () => JSON.parse(input.value) as string[],
    rerender,
  }
}

const candidate = (name: RegExp) =>
  screen.queryByRole('button', { name, pressed: false })

describe('ParticipantsField', () => {
  it('starts with the members of the form generation and finds everyone else by filter', async () => {
    const { user, ids } = setup({ generationName: '11th' })

    expect(candidate(/김앨리스/)).toBeVisible()
    expect(candidate(/이캐럴/)).toBeNull()

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Generation filter' }),
      ''
    )
    await user.type(
      screen.getByRole('textbox', { name: 'Search name' }),
      '이 캐럴'
    )
    expect(candidate(/김앨리스/)).toBeNull()
    await user.click(candidate(/이캐럴/)!)
    expect(ids()).toEqual(['m3'])
  })

  it('shows every generation when the form generation has no members', () => {
    setup({ generationName: '12th' })
    expect(candidate(/이캐럴/)).toBeVisible()
  })

  it('keeps chosen people on top, whatever the filter shows, and removes them there', async () => {
    const { user, ids } = setup({ defaultValue: ['m1', 'm3'] })

    await user.type(screen.getByRole('textbox', { name: 'Search name' }), 'bob')
    const chosen = screen.getByRole('list', { name: /selected members/i })
    expect(within(chosen).getAllByRole('listitem')).toHaveLength(2)

    await user.click(
      within(chosen).getByRole('button', { name: '김앨리스 Remove' })
    )
    expect(ids()).toEqual(['m3'])
  })

  it('selects and deselects only the people shown', async () => {
    const { user, ids } = setup({ defaultValue: ['m1'] })

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Part filter' }),
      'AI'
    )
    await user.click(screen.getByRole('button', { name: 'Select all shown' }))
    expect(ids()).toEqual(['m1', 'm2', 'm3'])
    await user.click(screen.getByRole('button', { name: 'Deselect all shown' }))
    expect(ids()).toEqual(['m1'])
  })

  it('adds a whole part to the people already chosen and skips ids that are not candidates', async () => {
    const { user, ids } = setup({
      defaultValue: ['m3'],
      quickAdd: { label: 'Add part', ids: ['m1', 'not-approved'] },
    })

    await user.click(screen.getByRole('button', { name: 'Add part' }))
    expect(ids()).toEqual(['m3', 'm1'])
    expect(screen.getByRole('button', { name: 'Add part' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Remove all' }))
    expect(ids()).toEqual([])
  })

  it('keeps saved participants who are no longer candidates', () => {
    const { ids } = setup({ defaultValue: ['gone'] })
    expect(
      screen.getByRole('button', { name: 'Unknown member Remove' })
    ).toBeVisible()
    expect(ids()).toEqual(['gone'])
  })
})
