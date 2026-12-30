import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import DataInput from '@/app/components/admin/data-input'
import DataTextarea from '@/app/components/admin/data-textarea'

describe('admin form components', () => {
  it('renders DataInput with value and required state', () => {
    render(
      <DataInput
        defaultValue={'Alice'}
        name={'name'}
        placeholder={'Name'}
        title={'Name'}
        required={true}
      />
    )

    const input = screen.getByPlaceholderText('Name')
    expect(input).toHaveValue('Alice')
    expect(input).toBeRequired()
  })

  it('renders DataTextarea with default value', () => {
    render(
      <DataTextarea
        defaultValue={'Hello'}
        name={'description'}
        placeholder={'Description'}
      />
    )

    expect(screen.getByPlaceholderText('Description')).toHaveValue('Hello')
  })
})
