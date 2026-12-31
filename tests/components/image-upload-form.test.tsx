import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const upload = vi.hoisted(() => ({
  uploadSingleImage: vi.fn(),
  uploadProfileImage: vi.fn(),
}))
vi.mock('@/lib/upload-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/upload-image')>()),
  ...upload,
}))

import UploadForm from '@/app/(admin)/auth/image-upload/upload-form'
import { ImageUploadError } from '@/lib/upload-image'

const files = (...names: string[]) =>
  names.map((name) => new File(['x'], `${name}.png`, { type: 'image/png' }))
const input = () =>
  screen.getByLabelText<HTMLInputElement>('Choose images', {
    selector: 'input',
  })
const sent = () =>
  upload.uploadSingleImage.mock.calls.map(([, file]) => (file as File).name)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('UploadForm', () => {
  it('uploads the picked files in order and tells the user to go back', async () => {
    render(<UploadForm locale={'en'} target={'sessions'} userId={'u'} />)
    await userEvent.upload(input(), files('a', 'b'))

    expect(await screen.findByText(/2 images uploaded/)).toHaveTextContent(
      'Go back to the conversation'
    )
    expect(sent()).toEqual(['a.png', 'b.png'])
    expect(upload.uploadSingleImage.mock.calls[0]![0]).toBe(
      '/api/admin/sessions/main-image'
    )
  })

  it('sends one profile image for the signed-in member', async () => {
    render(<UploadForm locale={'en'} target={'users'} userId={'u'} />)
    expect(input().multiple).toBe(false)
    const [picked] = files('a')
    await userEvent.upload(input(), picked!)
    expect(upload.uploadProfileImage).toHaveBeenCalledWith('u', picked)
  })

  // 도구는 올라간 파일을 모두 돌려준다. 다시 올릴 때 성공한 파일까지 보내면 사진이 두 번 들어간다.
  it('retries only the files that failed', async () => {
    upload.uploadSingleImage.mockImplementation(async (_url, file: File) => {
      if (file.name === 'b.png' && sent().length <= 3) throw new Error('no')
    })
    render(<UploadForm locale={'en'} target={'projects'} userId={'u'} />)
    await userEvent.upload(input(), files('a', 'b', 'c'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '1 image was not uploaded. Check the file format'
    )
    expect(screen.getByRole('status')).toHaveTextContent('2 images uploaded')

    await userEvent.click(
      screen.getByRole('button', { name: 'Try the failed image again' })
    )
    expect(await screen.findByText(/3 images uploaded/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(sent()).toEqual(['a.png', 'b.png', 'c.png', 'b.png'])
  })

  it('keeps the failed files while the user uploads others', async () => {
    upload.uploadSingleImage.mockImplementation(async (_url, file: File) => {
      if (['b.png', 'd.png'].includes(file.name)) throw new Error('no')
    })
    render(<UploadForm locale={'en'} target={'sessions'} userId={'u'} />)
    await userEvent.upload(input(), files('a', 'b'))
    await userEvent.upload(input(), files('c'))
    expect(await screen.findByText(/2 images uploaded/)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('1 image was not')
    await userEvent.upload(input(), files('d'))
    expect(screen.getByRole('alert')).toHaveTextContent('2 images were not')

    upload.uploadSingleImage.mockResolvedValue('')
    await userEvent.click(
      screen.getByRole('button', { name: 'Try the failed images again' })
    )
    expect(await screen.findByText(/4 images uploaded/)).toBeInTheDocument()
    expect(sent().slice(-2)).toEqual(['b.png', 'd.png'])
  })

  it('lets the user skip a file that cannot be uploaded', async () => {
    upload.uploadSingleImage.mockRejectedValueOnce(new Error('no'))
    render(<UploadForm locale={'en'} target={'sessions'} userId={'u'} />)
    await userEvent.upload(input(), files('a'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Skip the failed image' })
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(sent()).toEqual(['a.png'])
  })

  // 누른 버튼은 업로드가 시작되면 사라지거나 꺼진다.
  it('keeps the keyboard position in the form after a retry', async () => {
    upload.uploadSingleImage.mockRejectedValueOnce(new Error('no'))
    const { container } = render(
      <UploadForm locale={'en'} target={'sessions'} userId={'u'} />
    )
    await userEvent.upload(input(), files('a'))
    ;(await screen.findByRole('button', { name: /Try the failed/ })).focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText(/1 image uploaded/)).toBeInTheDocument()
    expect(container.firstElementChild).toHaveFocus()
  })

  it.each([
    [429, 'reached the upload limit'],
    [403, 'sign in again'],
  ])('stops at a %i and says why', async (status, reason) => {
    upload.uploadSingleImage.mockRejectedValue(
      new ImageUploadError('no', { status })
    )
    render(<UploadForm locale={'en'} target={'sessions'} userId={'u'} />)
    await userEvent.upload(input(), files('a', 'b'))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('2 images were not uploaded')
    expect(alert).toHaveTextContent(reason)
    expect(sent()).toEqual(['a.png'])
  })
})
