import { describe, expect, it } from 'vitest'
import {
  archiveCommonCopy,
  memberArchiveCopy,
  projectArchiveCopy,
  sessionArchiveCopy,
} from '@/lib/contents/archive-copy'

const sources = [
  archiveCommonCopy,
  sessionArchiveCopy,
  projectArchiveCopy,
  memberArchiveCopy,
]

describe('archive copy', () => {
  it('calls a 기수 a cohort in English, never a generation', () => {
    const english = sources
      .flatMap((copy) => Object.values(copy.en))
      // {generation} is the placeholder's name, not text a visitor sees.
      .map((text) => text.replaceAll('{generation}', ''))

    expect(english.filter((text) => /generation/i.test(text))).toEqual([])
    expect(sessionArchiveCopy.en.facetGeneration).toBe('Cohort')
  })

  it('labels the bare generation name wherever a title or link shows it', () => {
    for (const copy of sources) {
      const bare = Object.values(copy.en).filter(
        (text) =>
          text.includes('{generation}') && !/\{generation\} cohort/i.test(text)
      )
      expect(bare).toEqual([])
    }
  })
})
