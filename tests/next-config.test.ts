import { describe, expect, it } from 'vitest'
import nextConfig from '@/next.config'
import { REMOTE_IMAGE_PATTERNS } from '@/lib/image-url'

async function contentSecurityPolicy(): Promise<Map<string, string[]>> {
  const rules = await nextConfig.headers!()
  const header = rules
    .find((rule) => rule.source === '/:path*')
    ?.headers.find((item) => item.key === 'Content-Security-Policy')
  return new Map(
    (header?.value ?? '').split(';').map((directive) => {
      const [name = '', ...sources] = directive.trim().split(/\s+/)
      return [name, sources] as const
    })
  )
}

describe('Content-Security-Policy', () => {
  it('limits images to the site, inline previews and the optimizer hosts', async () => {
    const imgSrc = (await contentSecurityPolicy()).get('img-src')

    // 업로드 미리보기와 next/image 자리표시자는 data: 주소다.
    expect(imgSrc).toEqual(expect.arrayContaining(["'self'", 'data:']))
    for (const { hostname } of REMOTE_IMAGE_PATTERNS) {
      expect(imgSrc).toContain(`https://${hostname}`)
    }
    expect(imgSrc).not.toContain('*')
    expect(imgSrc).not.toContain('https:')
  })

  it('keeps the directives that were already there', async () => {
    const policy = await contentSecurityPolicy()

    expect(policy.get('base-uri')).toEqual(["'self'"])
    expect(policy.get('object-src')).toEqual(["'none'"])
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
  })
})
