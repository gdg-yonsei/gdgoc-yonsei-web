import { describe, expect, it } from 'vitest'
import { matchingPartNames } from '@/lib/site/part-names'

describe('matchingPartNames', () => {
  it('finds a stored name whatever its case, order or separator', () => {
    for (const stored of ['UX/UI', 'ui/ux', 'UI-UX', 'UX & UI', 'uiux']) {
      expect(matchingPartNames(['UI/UX'], ['Cloud', stored])).toEqual([stored])
    }
    expect(matchingPartNames(['Front-End'], ['Frontend', 'front end'])).toEqual(
      ['Frontend', 'front end']
    )
  })

  it('finds every numbered team of a part', () => {
    expect(
      matchingPartNames(['ML/AI'], ['ML/AI 1', 'ML/AI 2', 'Cloud', '2'])
    ).toEqual(['ML/AI 1', 'ML/AI 2'])
  })

  it('returns every stored spelling once', () => {
    expect(
      matchingPartNames(['UI/UX'], ['UX/UI', 'UI/UX', 'UX/UI', null])
    ).toEqual(['UX/UI', 'UI/UX'])
  })

  it('does not match a different part', () => {
    expect(
      matchingPartNames(['Back-End'], ['Front-End', 'Organizer', null])
    ).toEqual([])
    expect(matchingPartNames(['ML/AI'], ['AI', 'Email'])).toEqual([])
  })

  it('matches any of the names the site uses for a part', () => {
    expect(
      matchingPartNames(
        ['DevRel', 'Developer Relations'],
        ['Developer Relations', 'Devrel', 'Cloud']
      )
    ).toEqual(['Developer Relations', 'Devrel'])
  })
})
