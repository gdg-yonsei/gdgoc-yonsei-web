import { describe, expect, it } from 'vitest'
import {
  MAX_EMPHASIS_RUNS_PER_BLOCK,
  defuseEmphasisFlood,
  hasEmphasisFlood,
} from '@/lib/validations/markdown'
import { projectValidation } from '@/lib/validations/project'
import { sessionValidation } from '@/lib/validations/session'

/** 닫는 강조 기호만 이어지는 본문. 파서가 기호마다 문단 처음까지 되짚는다. */
const flood = 'a* '.repeat(33_333)

describe('markdown emphasis flood', () => {
  it('flags a paragraph packed with emphasis markers', () => {
    expect(hasEmphasisFlood(flood)).toBe(true)
    expect(
      hasEmphasisFlood('a_ '.repeat(MAX_EMPHASIS_RUNS_PER_BLOCK + 1))
    ).toBe(true)
    expect(hasEmphasisFlood('*_'.repeat(MAX_EMPHASIS_RUNS_PER_BLOCK))).toBe(
      true
    )
  })

  it('accepts ordinary documents, however long', () => {
    const paragraph = 'Some **bold** and _italic_ text with a snake_case_name.'
    const longDocument = Array.from({ length: 1500 }, () => paragraph).join(
      '\n\n'
    )

    expect(longDocument.length).toBeGreaterThan(80_000)
    expect(hasEmphasisFlood(longDocument)).toBe(false)
    expect(hasEmphasisFlood('* item\n'.repeat(500))).toBe(false)
    expect(hasEmphasisFlood('')).toBe(false)
  })

  it('escapes the markers of the flooded paragraph only', () => {
    const defused = defuseEmphasisFlood(`**kept**\n\n${flood}\n\n_also kept_`)

    expect(defused.startsWith('**kept**\n\n')).toBe(true)
    expect(defused.endsWith('\n\n_also kept_')).toBe(true)
    expect(defused).toContain('a\\* a\\* ')
    expect(hasEmphasisFlood(defused.replaceAll('\\*', ''))).toBe(false)
    expect(defuseEmphasisFlood('plain *text*')).toBe('plain *text*')
  })

  // 이미 이스케이프된 기호에 백슬래시를 더 붙이면 `\\*`가 되어 기호가 다시 살아난다.
  it('keeps escaped markers escaped and handles escaped backslashes', () => {
    const escaped = String.raw`a\* `.repeat(MAX_EMPHASIS_RUNS_PER_BLOCK + 1)
    expect(defuseEmphasisFlood(escaped)).toBe(escaped)

    const literalBackslash = String.raw`a\\* `
    expect(
      defuseEmphasisFlood(
        literalBackslash.repeat(MAX_EMPHASIS_RUNS_PER_BLOCK + 1)
      )
    ).toBe(String.raw`a\\\* `.repeat(MAX_EMPHASIS_RUNS_PER_BLOCK + 1))
  })
})

describe('markdown bodies in admin input', () => {
  const project = {
    name: 'Project',
    nameKo: '프로젝트',
    description: 'desc',
    descriptionKo: '설명',
    content: 'content',
    contentKo: '콘텐츠',
    mainImage: '/main.png',
    contentImages: ['/1.png'],
    participants: ['u1'],
    generationId: '10',
    repoUrl: null,
    demoUrl: null,
  }
  const session = {
    name: 'Session',
    nameKo: '세션',
    description: 'desc',
    descriptionKo: '설명',
    mainImage: '/main.png',
    contentImages: ['/1.png'],
    location: 'A101',
    locationKo: '에이101',
    maxCapacity: 10,
    internalOpen: true,
    publicOpen: false,
    startAt: new Date('2025-01-01T10:00:00.000Z'),
    endAt: new Date('2025-01-01T12:00:00.000Z'),
    partId: '1',
    participantId: ['u1'],
    type: 'Part Session' as const,
    category: 'part_session' as const,
    displayOnWebsite: true,
  }

  it('rejects a project body that floods the parser', () => {
    expect(projectValidation.safeParse(project).success).toBe(true)
    expect(
      projectValidation.safeParse({ ...project, content: flood }).success
    ).toBe(false)
    expect(
      projectValidation.safeParse({ ...project, contentKo: flood }).success
    ).toBe(false)
  })

  it('rejects a session description that floods the parser', () => {
    expect(sessionValidation.safeParse(session).success).toBe(true)
    expect(
      sessionValidation.safeParse({ ...session, description: flood }).success
    ).toBe(false)
    expect(
      sessionValidation.safeParse({ ...session, descriptionKo: flood }).success
    ).toBe(false)
  })
})
