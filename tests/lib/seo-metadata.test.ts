import { describe, expect, it } from 'vitest'
import {
  createLocalizedMetadata,
  getAbsoluteUrl,
  getLanguageAlternates,
  getLocalizedUrl,
  summarizeForMetadata,
} from '@/lib/seo/metadata'
import { localizeSitemapEntries } from '@/lib/seo/sitemap'
import { serializeJsonLd } from '@/app/components/json-ld'

describe('SEO URL and metadata helpers', () => {
  it('builds canonical locale URLs without trailing slashes', () => {
    expect(getLocalizedUrl('en')).toBe('https://gdgoc.yonsei.ac.kr/en')
    expect(getLocalizedUrl('ko', '/calendar/')).toBe(
      'https://gdgoc.yonsei.ac.kr/ko/calendar'
    )
  })

  it('keeps external asset URLs and resolves local asset paths', () => {
    expect(getAbsoluteUrl('https://cdn.example.com/image.png')).toBe(
      'https://cdn.example.com/image.png'
    )
    expect(getAbsoluteUrl('/project-default.png')).toBe(
      'https://gdgoc.yonsei.ac.kr/project-default.png'
    )
  })

  it('creates a full, bidirectional hreflang set with x-default', () => {
    expect(getLanguageAlternates('/calendar')).toEqual({
      en: 'https://gdgoc.yonsei.ac.kr/en/calendar',
      ko: 'https://gdgoc.yonsei.ac.kr/ko/calendar',
      'x-default': 'https://gdgoc.yonsei.ac.kr/en/calendar',
    })
  })

  it('creates self-referencing canonical and localized social metadata', () => {
    const metadata = createLocalizedMetadata({
      locale: 'ko',
      path: '/calendar',
      title: '캘린더',
      description: 'GDGoC Yonsei의 공식 일정입니다.',
    })

    expect(metadata.alternates?.canonical).toBe(
      'https://gdgoc.yonsei.ac.kr/ko/calendar'
    )
    expect(metadata.alternates?.languages).toEqual({
      en: 'https://gdgoc.yonsei.ac.kr/en/calendar',
      ko: 'https://gdgoc.yonsei.ac.kr/ko/calendar',
      'x-default': 'https://gdgoc.yonsei.ac.kr/en/calendar',
    })
    expect(metadata.openGraph).toMatchObject({
      locale: 'ko_KR',
      alternateLocale: ['en_US'],
      url: 'https://gdgoc.yonsei.ac.kr/ko/calendar',
      images: [{ url: 'https://gdgoc.yonsei.ac.kr/opengraph-image.png' }],
    })
    expect(metadata.twitter).toMatchObject({
      images: ['https://gdgoc.yonsei.ac.kr/twitter-image.png'],
    })
  })

  it('lets file-based route images supply OG and Twitter assets on detail pages', () => {
    const metadata = createLocalizedMetadata({
      locale: 'ko',
      path: '/session/4th/session-id',
      title: '대표 이미지가 있는 세션',
      description: '동적으로 생성되는 공유 이미지입니다.',
      generatedSocialImage: true,
    })

    expect(metadata.openGraph).not.toHaveProperty('images')
    expect(metadata.twitter).not.toHaveProperty('images')
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image' })
  })

  it('strips markup and limits dynamic descriptions', () => {
    const description = summarizeForMetadata(
      '# Heading\n\n[A useful link](https://example.com) ' +
        'detail '.repeat(40),
      'Fallback'
    )

    expect(description).not.toContain('#')
    expect(description).not.toContain('https://')
    expect(description.length).toBeLessThanOrEqual(160)
    expect(description.endsWith('…')).toBe(true)
  })

  it('keeps pages indexable unless asked otherwise', () => {
    const indexable = createLocalizedMetadata({
      locale: 'en',
      path: '/session/25-26',
      title: '25-26 Sessions',
      description: 'Sessions',
    })
    const hidden = createLocalizedMetadata({
      locale: 'en',
      path: '/session/24-25',
      title: '24-25 Sessions',
      description: 'Sessions',
      noindex: true,
    })

    expect(indexable.robots).toEqual({ index: true, follow: true })
    expect(hidden.robots).toEqual({ index: false, follow: true })
  })
})

describe('localized sitemap entries', () => {
  it('emits every locale with the same complete hreflang set', () => {
    const entries = localizeSitemapEntries([
      { path: '/calendar', lastModified: new Date('2026-07-01T00:00:00Z') },
    ])

    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => entry.url)).toEqual([
      'https://gdgoc.yonsei.ac.kr/en/calendar',
      'https://gdgoc.yonsei.ac.kr/ko/calendar',
    ])

    for (const entry of entries) {
      expect(entry.alternates?.languages).toEqual({
        en: 'https://gdgoc.yonsei.ac.kr/en/calendar',
        ko: 'https://gdgoc.yonsei.ac.kr/ko/calendar',
        'x-default': 'https://gdgoc.yonsei.ac.kr/en/calendar',
      })
    }
  })
})

describe('JSON-LD serialization', () => {
  it('escapes markup that could terminate the script element', () => {
    const serialized = serializeJsonLd({ name: '</script><script>alert(1)' })

    expect(serialized).not.toContain('<')
    expect(serialized).toContain('\\u003c/script>')
  })

  it('summarizes a hostile 100,000-character description without stalling', () => {
    for (const filler of ['[', '![', '<', '[a](', '[a]']) {
      const hostile = filler.repeat(Math.ceil(100_000 / filler.length))
      const started = performance.now()
      const summary = summarizeForMetadata(hostile, 'fallback')

      // 줄이기 전에 정규식을 돌리면 '[' 10만 자 하나에 몇 초가 걸린다.
      expect(performance.now() - started, filler).toBeLessThan(2_000)
      expect(summary.length, filler).toBeLessThanOrEqual(160)
    }
  })

  it('still strips markdown from the part of a long description it keeps', () => {
    const summary = summarizeForMetadata(
      `![cover](https://image.gdgyonsei.moveto.kr/projects/a.webp) **Hello** [docs](https://example.com) ${'word '.repeat(30_000)}`,
      'fallback'
    )

    expect(summary.startsWith('Hello docs word word')).toBe(true)
    expect(summary.endsWith('…')).toBe(true)
    expect(summary.length).toBeLessThanOrEqual(160)
  })
})
