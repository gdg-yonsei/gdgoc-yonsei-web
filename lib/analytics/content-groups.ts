/** 공개 사이트 경로를 콘텐츠 그룹으로 묶는다. 같은 표를 SQL에서도 써서 화면과 집계가 어긋나지 않게 한다. */

export const CONTENT_GROUPS = [
  'home',
  'session-list',
  'session-detail',
  'project-list',
  'project-detail',
  'member',
  'calendar',
  'legal',
  'other',
] as const

export type ContentGroup = (typeof CONTENT_GROUPS)[number]

/**
 * 위에서부터 먼저 맞는 규칙이 이긴다. `globs`와 `exceptGlob`은 `pattern`과 같은 경로를 고르는 SQLite GLOB이고,
 * 언어(`/en`, `/ko`) 뒤의 글자에만 맞춘다. GLOB의 `*`는 `/`도 포함하므로 더 깊은 경로는 `exceptGlob`으로 뺀다.
 */
export const CONTENT_GROUP_RULES: ReadonlyArray<{
  group: ContentGroup
  pattern: string
  globs: readonly string[]
  exceptGlob?: string
}> = [
  { group: 'home', pattern: '^/(en|ko)$', globs: [''] },
  {
    group: 'session-detail',
    pattern: '^/(en|ko)/session/[^/]+/[^/]+$',
    globs: ['/session/?*/?*'],
    exceptGlob: '/session/*/*/*',
  },
  {
    group: 'session-list',
    pattern: '^/(en|ko)/session(/[^/]+)?$',
    globs: ['/session', '/session/?*'],
    exceptGlob: '/session/*/*',
  },
  {
    group: 'project-detail',
    pattern: '^/(en|ko)/project/[^/]+/[^/]+$',
    globs: ['/project/?*/?*'],
    exceptGlob: '/project/*/*/*',
  },
  {
    group: 'project-list',
    pattern: '^/(en|ko)/project(/[^/]+)?$',
    globs: ['/project', '/project/?*'],
    exceptGlob: '/project/*/*',
  },
  {
    group: 'member',
    pattern: '^/(en|ko)/member(/[^/]+)?$',
    globs: ['/member', '/member/?*'],
    exceptGlob: '/member/*/*',
  },
  {
    group: 'calendar',
    pattern: '^/(en|ko)/calendar$',
    globs: ['/calendar'],
  },
  {
    group: 'legal',
    pattern: '^/(en|ko)/(privacy-policy|terms-of-service)$',
    globs: ['/privacy-policy', '/terms-of-service'],
  },
]

const COMPILED = CONTENT_GROUP_RULES.map((rule) => ({
  ...rule,
  regex: new RegExp(rule.pattern),
}))

export function contentGroupOf(path: string): ContentGroup {
  return COMPILED.find((rule) => rule.regex.test(path))?.group ?? 'other'
}
