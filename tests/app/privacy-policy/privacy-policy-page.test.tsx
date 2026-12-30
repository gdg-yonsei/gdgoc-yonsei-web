import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { setRootParams } from '@/tests/mocks/next-root-params'
import PrivacyPolicyPage from '@/app/(home)/[lang]/privacy-policy/page'

// JSX의 빈 표현식 뒤에 남은 문장 부호는 화면에 글자로 찍힌다.
function strayPunctuation(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const found: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? ''
    if (/^[;,]$/.test(text)) found.push(text)
  }
  return found
}

describe('privacy policy page', () => {
  it.each(['ko', 'en'])('renders no stray punctuation in %s', async (lang) => {
    setRootParams({ lang })
    const { container } = render(await PrivacyPolicyPage())
    expect(container.querySelector('#analytics')).not.toBeNull()
    expect(strayPunctuation(container)).toEqual([])
  })

  it.each([
    ['ko', '최대 90일', '국외 이전', '2026년 12월 30일'],
    ['en', 'up to 90 days', 'Overseas Transfer', 'December 30, 2026'],
  ])(
    'names the company that stores the data and how long backups stay in %s',
    async (lang, period, transfer, date) => {
      setRootParams({ lang })
      const { container } = render(await PrivacyPolicyPage())
      const text = (id: string) =>
        container.querySelector(id)!.textContent.replace(/\s+/g, ' ')
      expect(text('#retention')).toContain(period)
      expect(text('#outsourcing')).toContain(transfer)
      expect(text('#outsourcing')).toContain('Cloudflare, Inc.')
      expect(text('#outsourcing')).toContain(period)
      expect(text('#change').split(date)).toHaveLength(3)
      expect(container.textContent).not.toMatch(/Oracle|오라클/)
    }
  )
})
