import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import SafeMDX from '@/app/components/safe-mdx'

describe('SafeMDX', () => {
  it('renders markdown formatting without evaluating raw HTML', () => {
    const source = `
# Heading

**bold**

<img src="x" onerror="alert(1)" />
`

    const { container } = render(<SafeMDX source={source} />)

    expect(
      screen.getByRole('heading', { level: 1, name: 'Heading' })
    ).toBeInTheDocument()
    expect(container.querySelector('strong')).toHaveTextContent('bold')
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).not.toContain('alert(1)')
  })

  it('returns empty markup for empty content', () => {
    const { container } = render(<SafeMDX source={null} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('demotes headings under a page that already has its own h1', () => {
    const { container } = render(
      <SafeMDX source={'# Overview\n\n###### Deep'} headingOffset={1} />
    )

    expect(container.querySelector('h1')).toBeNull()
    expect(container.querySelector('h2')).toHaveTextContent('Overview')

    expect(container.querySelector('h6')).toHaveTextContent('Deep')
  })

  it('draws body images only from the site image host or a site path', () => {
    const { container } = render(
      <SafeMDX
        source={[
          '![uploaded](https://image.gdgyonsei.moveto.kr/projects/a.webp)',
          '![local](/project-default.png)',
          '![tracker](https://attacker.example/p.png?id=1)',
          '![other google content](https://lh3.googleusercontent.com/pw/x)',
          '![protocol relative](//attacker.example/p.png)',
          '![insecure](http://image.gdgyonsei.moveto.kr/projects/a.webp)',
        ].join('\n\n')}
      />
    )

    expect(
      [...container.querySelectorAll('img')].map((img) =>
        img.getAttribute('src')
      )
    ).toEqual([
      'https://image.gdgyonsei.moveto.kr/projects/a.webp',
      '/project-default.png',
    ])
    expect(container.innerHTML).not.toContain('attacker.example')
    // 그리지 않은 이미지는 대체 텍스트를 남겨 자리가 말없이 비지 않게 한다.
    expect(container).toHaveTextContent('tracker')
    expect(container).toHaveTextContent('other google content')
  })

  it('renders a body packed with emphasis markers without stalling', () => {
    const started = performance.now()
    const { container } = render(
      <SafeMDX source={`**Intro**\n\n${'a* '.repeat(33_333)}`} />
    )

    // 막지 않으면 이 본문 하나의 파싱에 십여 초가 걸린다. 바쁜 CI에서도 흔들리지 않게 넉넉히 잡는다.
    expect(performance.now() - started).toBeLessThan(8_000)
    expect(container.querySelector('strong')).toHaveTextContent('Intro')
    expect(container.textContent).toContain('a* a* a*')
  }, 30_000)
})
