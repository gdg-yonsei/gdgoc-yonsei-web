import { Activity } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SessionForm from '@/app/(admin)/admin/sessions/_components/session-form'
import ProjectForm from '@/app/(admin)/admin/projects/_components/project-form'
import type { ActionError } from '@/lib/server/services/admin/types'

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.ComponentProps<'a'>) => (
    <a {...props}>{children}</a>
  ),
}))

const members = [
  {
    id: 'm1',
    name: 'alice',
    firstName: 'Alice',
    lastName: 'Kim',
    firstNameKo: '앨리스',
    lastNameKo: '김',
    isForeigner: false,
    memberships: [{ generationId: 11, generation: '11th', part: 'Frontend' }],
  },
]
const parts = [
  { id: 101, name: 'Frontend', memberIds: ['m1'] },
  { id: 102, name: 'Backend', memberIds: [] },
]

const session = {
  name: 'Session',
  nameKo: '세션',
  type: 'Part Session' as const,
  category: 'hackathon' as const,
  startAt: '2025-06-01T10:00',
  endAt: '2025-06-01T12:00',
  location: 'Room',
  locationKo: '강의실',
  partId: 102,
  internalOpen: true,
  publicOpen: false,
  maxCapacity: 20,
  participantIds: ['m1'],
  description: 'Description',
  descriptionKo: '설명',
  displayOnWebsite: true,
  mainImage: '/session-default.png',
  images: [] as string[],
}

function renderSession(
  props: Partial<Parameters<typeof SessionForm>[0]> = {},
  result: ActionError = { error: '' }
) {
  const submissions: FormData[] = []
  const action = vi.fn(async (_state: ActionError, formData: FormData) => {
    submissions.push(formData)
    return result
  })
  render(
    <SessionForm
      action={action}
      generationName="11th"
      members={members}
      parts={parts}
      {...props}
    />
  )
  return { user: userEvent.setup(), action, submissions }
}

const save = () => screen.getByRole('button', { name: 'Save' })
const box = (name: RegExp) => screen.getByRole('textbox', { name })

// jsdom에는 스크롤이 없다.
Element.prototype.scrollIntoView = () => {}

afterEach(() => vi.restoreAllMocks())

describe('session form', () => {
  it('starts a new session without participants, category or capacity', async () => {
    renderSession()

    expect(screen.getByLabelText(/^Max Capacity/)).toHaveValue(null)
    const categories = screen.getByRole('group', { name: /Activity category/ })
    for (const radio of within(categories).getAllByRole('radio')) {
      expect(radio).not.toBeChecked()
    }
    expect(screen.getByText('0 selected')).toBeVisible()
    expect(await screen.findByText(/10 left to fill in/)).toBeVisible()
    // 처음부터 빨갛게 표시하지 않는다.
    expect(screen.queryByText('Fill this in.')).toBeNull()
  })

  it('shows every problem next to its field at once and moves to the first', async () => {
    const { user, action } = renderSession()

    await user.type(box(/^Name \(Korean\)/), '세션')
    await user.click(save())

    expect(action).not.toHaveBeenCalled()
    const english = box(/^Name \(English\)/)
    expect(english).toHaveFocus()
    expect(english).toBeInvalid()
    expect(english).toHaveAccessibleDescription('Fill this in.')
    expect(box(/^Name \(Korean\)/)).not.toBeInvalid()
    expect(screen.getByText('Choose one.')).toBeVisible()
    expect(screen.getAllByText('Fill this in.')).toHaveLength(8)
  })

  it('jumps to a field from the save bar', async () => {
    const { user } = renderSession({ session: { ...session, location: '' } })

    await user.click(
      await screen.findByRole('link', { name: 'Location (English)' })
    )
    expect(box(/^Location \(English\)/)).toHaveFocus()
  })

  it('explains an impossible schedule as soon as the field is left', async () => {
    const { user } = renderSession({ session })

    const end = screen.getByLabelText(/^End Time/)
    await user.clear(end)
    await user.type(end, '2025-06-01T09:00')
    await user.tab()

    expect(end).toHaveAccessibleDescription(
      'The end time must be later than the start time.'
    )
  })

  it('keeps chosen participants when the part changes', async () => {
    const { user, submissions } = renderSession({ session })

    await user.click(screen.getByRole('radio', { name: 'Frontend' }))
    await user.click(save())

    await waitFor(() => expect(submissions).toHaveLength(1))
    expect(submissions[0]!.get('partId')).toBe('101')
    expect(submissions[0]!.get('participantId')).toBe('["m1"]')
  })

  it('warns about mail only while creating an open future session', async () => {
    const mail = /Saving emails the members/
    const { user } = renderSession()

    expect(screen.queryByText(mail)).toBeNull()
    await user.type(screen.getByLabelText(/^End Time/), '2099-06-01T09:00')
    expect(screen.getByText(mail)).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: 'Internal Open' }))
    expect(screen.queryByText(mail)).toBeNull()
  })

  it('points an ended session without photos to the image field', async () => {
    renderSession({ session })
    expect(
      await screen.findByText(/This ended session has no content images/)
    ).toBeVisible()
    expect(screen.getByText('Nothing is missing.')).toBeVisible()
  })

  it('keeps the input and marks the field when the server rejects an image', async () => {
    const { user } = renderSession(
      { session },
      {
        error: 'Not saved. Fix the marked fields.',
        fieldErrors: { mainImage: 'Upload it again.' },
      }
    )

    await user.type(box(/^Name \(English\)/), ' two')
    await user.click(save())

    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.')
    expect(screen.getByText('Upload it again.')).toBeVisible()
    expect(box(/^Name \(English\)/)).toHaveValue('Session two')
  })

  it('keeps the input when the save never reaches the server', async () => {
    const { user, action } = renderSession({ session })
    action.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    await user.type(box(/^Name \(English\)/), ' two')
    await user.click(save())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Try again in a moment.'
    )
    expect(box(/^Name \(English\)/)).toHaveValue('Session two')
  })

  it('does not save when Enter is pressed in the member search', async () => {
    const { user, action } = renderSession({ session })
    await user.type(
      screen.getByRole('textbox', { name: 'Search name' }),
      'alice{Enter}'
    )
    expect(action).not.toHaveBeenCalled()
    await user.type(box(/^Name \(English\)/), '{Enter}')
    expect(action).toHaveBeenCalledOnce()
  })

  it('drops a server error once the image is replaced, even when the next save is blocked', async () => {
    // jsdom에서는 올릴 수 없으므로 올린 결과가 숨은 입력에 들어온 것처럼 알린다.
    const { user, action } = renderSession(
      { session },
      { error: 'Not saved.', fieldErrors: { mainImage: 'Upload it again.' } }
    )
    await user.click(save())
    expect(await screen.findByText('Upload it again.')).toBeVisible()

    // 서버는 본문 이미지의 문제도 mainImage로 알린다.
    fireEvent.input(document.querySelector('input[name="contentImages"]')!)
    expect(screen.queryByText('Upload it again.')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    await user.clear(box(/^Name \(English\)/))
    await user.click(save())
    expect(action).toHaveBeenCalledOnce()
    expect(screen.queryByText('Upload it again.')).toBeNull()
  })

  it('jumps past delete and add-everyone buttons to the control that fixes the field', async () => {
    const { user } = renderSession({
      session: { ...session, maxCapacity: 1, participantIds: ['m1', 'm2'] },
    })
    const warning = await screen.findByText(/exceed the capacity/)
    await user.click(within(warning).getByRole('link'))
    expect(screen.getByRole('textbox', { name: 'Search name' })).toHaveFocus()
  })

  it('shows a server error that belongs to no field in the save bar', async () => {
    const { user } = renderSession(
      { session },
      { error: 'Not saved.', fieldErrors: { _: 'Something is wrong.' } }
    )
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Something is wrong.'
    )
  })

  it('tells operators to create a part when the generation has none', () => {
    renderSession({ parts: [] })
    expect(screen.getByRole('link', { name: 'Go to parts' })).toHaveAttribute(
      'href',
      '/admin/parts'
    )
  })
})

describe('leaving with unsaved input', () => {
  function leave() {
    const link = document.createElement('a')
    link.href = '/admin/sessions'
    link.textContent = 'Leave'
    document.body.append(link)
    const followed = vi.fn((event: MouseEvent) => event.preventDefault())
    link.addEventListener('click', followed)
    link.click()
    link.remove()
    return followed
  }

  it('asks only when something changed, and stays when the answer is no', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { user } = renderSession({ session })

    expect(leave()).toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()

    await user.type(box(/^Name \(English\)/), '!')
    expect(leave()).not.toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledOnce()

    // 되돌리면 다시 바뀐 것이 없다.
    await user.type(box(/^Name \(English\)/), '{Backspace}')
    expect(leave()).toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledOnce()
  })

  it('still knows about the input after the page was hidden and shown again', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const form = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <SessionForm
          action={vi.fn()}
          generationName="11th"
          members={members}
          parts={parts}
          session={session}
        />
      </Activity>
    )
    const { rerender } = render(form('visible'))
    await userEvent.type(box(/^Name \(English\)/), '!')

    rerender(form('hidden'))
    leave()
    expect(confirm).not.toHaveBeenCalled()

    rerender(form('visible'))
    expect(box(/^Name \(English\)/)).toHaveValue('Session!')
    leave()
    expect(confirm).toHaveBeenCalledOnce()
  })

  it('counts a changed participant list as unsaved input', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { user } = renderSession({ session })

    await user.click(screen.getByRole('button', { name: '김앨리스 Remove' }))
    expect(leave()).toHaveBeenCalled()
    expect(confirm).toHaveBeenCalledOnce()
  })
})

describe('project form', () => {
  it('marks what a project needs and says that saving publishes it', async () => {
    const action = vi.fn(async () => ({ error: '' }))
    render(
      <ProjectForm
        action={action}
        generation={{ id: 11, name: '11th' }}
        members={members}
        tagNames={[]}
      />
    )

    expect(box(/^Name \(Korean\)/)).toBeRequired()
    expect(await screen.findByText(/on the website right away/)).toBeVisible()
    await userEvent.click(save())

    expect(action).not.toHaveBeenCalled()
    expect(screen.getByText('Add at least one person.')).toBeVisible()
    expect(
      screen.getByRole('button', { name: /^Main Image/ })
    ).toHaveAccessibleDescription('Upload an image.')
    expect(
      screen.getByRole('button', { name: /^Content Images/ })
    ).toHaveAccessibleDescription('Upload an image.')
    expect(
      screen.getByRole('textbox', { name: 'Search name' })
    ).toHaveAccessibleDescription('Add at least one person.')
  })
})

describe('body preview', () => {
  it('renders the text with the same restrictions as the public page', async () => {
    const { user } = renderSession({
      session: {
        ...session,
        description: [
          '# Title',
          '![tracker](https://attacker.example/p.png?id=1)',
          '![uploaded](https://image.gdgyonsei.moveto.kr/sessions/a.webp)',
          '<img src="https://attacker.example/raw.png" />',
        ].join('\n\n'),
      },
    })

    await user.click(screen.getByRole('button', { name: 'Show preview' }))
    const preview = screen.getByRole('region', {
      name: /^Description \(English\)/,
    })
    expect(preview.querySelector('h1')).toHaveTextContent('Title')
    expect(
      [...preview.querySelectorAll('img')].map((img) => img.getAttribute('src'))
    ).toEqual(['https://image.gdgyonsei.moveto.kr/sessions/a.webp'])
  })
})

describe('switching the generation while writing', () => {
  it('keeps the input and moves to a part of the new generation', async () => {
    const form = (partList: typeof parts) => (
      <SessionForm
        action={vi.fn()}
        generationName="11th"
        members={members}
        parts={partList}
      />
    )
    const { rerender } = render(form(parts))
    const user = userEvent.setup()
    await user.type(box(/^Name \(English\)/), 'Kept')
    await user.click(screen.getByRole('radio', { name: 'Backend' }))

    rerender(form([{ id: 201, name: 'AI', memberIds: ['m1'] }]))
    expect(screen.getByRole('radio', { name: 'AI' })).toBeChecked()
    expect(box(/^Name \(English\)/)).toHaveValue('Kept')
    await user.click(
      screen.getByRole('button', { name: 'Add everyone in this part' })
    )
    expect(screen.getByText('1 selected')).toBeVisible()

    rerender(form(parts))
    expect(screen.getByRole('radio', { name: 'Backend' })).toBeChecked()

    // 저장 막대도 입력을 기다리지 않고 따라온다.
    expect(screen.getByText(/^9 left to fill in/)).toBeVisible()
    rerender(form([]))
    expect(screen.getByText(/^10 left to fill in/)).toBeVisible()
  })
})
