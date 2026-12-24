import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import MDXEditor from '@/app/components/admin/mdx-editor'

vi.mock('@/app/components/admin/admin-i18n-provider', () => ({
  useAdminI18n: () => ({ t: (key: string) => key }),
}))

describe('MDXEditor preview', () => {
  it('renders stored content with the same restrictions as the public page', () => {
    const { container } = render(
      <MDXEditor
        title="Content"
        name="content"
        placeholder=""
        defaultValue={[
          '# Title',
          '![tracker](https://attacker.example/p.png?id=1)',
          '![uploaded](https://image.gdgyonsei.moveto.kr/projects/a.webp)',
          '<img src="https://attacker.example/raw.png" />',
        ].join('\n\n')}
      />
    )

    expect(container.querySelector('h1')).toHaveTextContent('Title')
    expect(
      [...container.querySelectorAll('img')].map((img) =>
        img.getAttribute('src')
      )
    ).toEqual(['https://image.gdgyonsei.moveto.kr/projects/a.webp'])
  })
})
