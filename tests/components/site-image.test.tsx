import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { getImageProps, type ImageProps } from 'next/image'
import type { SiteImageProps } from '@/app/components/site-image'
import { transformedImageUrl } from '@/lib/image-url'

const { default: SiteImage } = await vi.importActual<
  typeof import('@/app/components/site-image')
>('@/app/components/site-image')

const UPLOAD = 'https://image.gdgyonsei.moveto.kr/sessions/a.webp'

function attributes(props: SiteImageProps) {
  const { container } = render(<SiteImage {...props} />)
  const img = container.querySelector('img')!
  return Object.fromEntries(
    [...img.attributes].map(({ name, value }) => [name, value])
  )
}

describe('SiteImage', () => {
  // 앱이 실제로 쓰는 모양들. 주소만 Cloudflare 변환으로 바뀌고 srcset·sizes·로딩은 next/image와 같아야 한다.
  it.each<[string, SiteImageProps]>([
    ['a fixed size', { src: UPLOAD, alt: '', width: 600, height: 400 }],
    [
      'a fixed size with sizes',
      { src: UPLOAD, alt: '', width: 112, height: 84, sizes: '88px' },
    ],
    [
      'fill with viewport sizes',
      {
        src: '/project-default.png',
        alt: 'Cover',
        fill: true,
        sizes: '(min-width: 1152px) 1104px, calc(100vw - 2rem)',
      },
    ],
    [
      'fill that fills half the screen',
      { src: UPLOAD, alt: '', fill: true, sizes: '50vw' },
    ],
  ])('matches next/image for %s', async (_, props) => {
    const expected = render(
      // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
      <img
        {...getImageProps({
          ...(props as ImageProps),
          loader: ({ src, width }) => transformedImageUrl(src, width)!,
        }).props}
      />
    ).container.querySelector('img')!

    expect(attributes(props)).toEqual(
      Object.fromEntries(
        [...expected.attributes].map(({ name, value }) => [name, value])
      )
    )
  })

  it('loads a preloaded image at once and announces it to the browser', () => {
    expect(
      attributes({ src: UPLOAD, alt: '', fill: true, preload: true }).loading
    ).toBeUndefined()
    const link = document.head.querySelector('link[rel="preload"][as="image"]')
    expect(link?.getAttribute('imagesrcset')).toContain('/cdn-cgi/image/')
  })

  it.each([
    ['/logos/yonsei-university.svg'],
    ['blob:https://gdgoc.yonsei.ac.kr/1'],
    ['data:image/png;base64,AAAA'],
  ])('sends %s as it is', (src) => {
    const img = attributes({ src, alt: '', width: 10, height: 10 })
    expect(img.src).toBe(src)
    expect(img.srcset).toBeUndefined()
  })

  it('requests nothing from a host outside the allow-list', () => {
    const img = attributes({
      src: 'https://attacker.example/a.png',
      alt: 'x',
      width: 10,
      height: 10,
    })
    expect(img.src).toBeUndefined()
    expect(img.srcset).toBeUndefined()
  })
})
