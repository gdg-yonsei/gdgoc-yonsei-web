import { describe, expect, it } from 'vitest'
import { aboutSectionContents } from '@/lib/contents/about-section'
import { activitySectionContents } from '@/lib/contents/activity-section'
import { partsSectionContent } from '@/lib/contents/parts-section'
import { chromeCopy, heroCopy, landingCopy } from '@/lib/contents/site-copy'

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, shape(entry)])
    )
  }
  return typeof value
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(strings)
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(strings)
  }
  return []
}

/** Everything the landing page prints, by language. */
const everything = {
  en: strings([
    landingCopy.en,
    heroCopy.en,
    chromeCopy.en,
    aboutSectionContents.gdg.en,
    activitySectionContents.map(({ content }) => content.en),
    partsSectionContent.map(({ content }) => content.en),
  ]),
  ko: strings([
    landingCopy.ko,
    heroCopy.ko,
    chromeCopy.ko,
    aboutSectionContents.gdg.ko,
    activitySectionContents.map(({ content }) => content.ko),
    partsSectionContent.map(({ content }) => content.ko),
  ]),
}

describe('landing copy', () => {
  it('has the same structure in English and Korean', () => {
    expect(shape(landingCopy.ko)).toEqual(shape(landingCopy.en))
  })

  it('never leaves a string empty', () => {
    for (const text of [...everything.en, ...everything.ko]) {
      expect(text.trim()).not.toBe('')
    }
  })

  it('names the chapter GDGoC Yonsei and its units parts', () => {
    for (const text of [...everything.en, ...everything.ko]) {
      expect(text).not.toMatch(/GDG Yonsei|GDG on Campus Yonsei/)
    }
    for (const text of everything.en) {
      expect(text).not.toMatch(/department/i)
    }
  })

  it('keeps one polite register in Korean', () => {
    for (const text of everything.ko) {
      expect(text).not.toMatch(/니다\b|니다[.,]/)
    }
  })

  it('uses no em dash', () => {
    for (const text of [...everything.en, ...everything.ko]) {
      expect(text).not.toContain('\u2014')
    }
  })

  it('stays inside the Latin font subset: no arrow glyphs', () => {
    // An arrow (U+2190–21FF) makes the browser fetch Google Sans Flex's
    // symbols subset for a single title (see common-components.test.tsx).
    for (const text of [...everything.en, ...everything.ko]) {
      expect(text).not.toMatch(/[\u2190-\u21ff]/)
    }
  })

  it('names the same Bridge Hackathon universities in both languages', () => {
    for (const copy of [landingCopy.en, landingCopy.ko]) {
      expect(copy.programs.kickers['The Bridge Hackathon']).toBe(
        'Yonsei · Korea · UTokyo · Waseda'
      )
    }
  })

  it('keeps the Solution Challenge numbers identical across languages', () => {
    expect(landingCopy.ko.funnel.steps.map((step) => step.value)).toEqual(
      landingCopy.en.funnel.steps.map((step) => step.value)
    )
  })
})
