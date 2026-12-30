import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkProjectForm,
  checkSessionForm,
  sessionNotes,
} from '@/lib/admin/record-form-rules'
import {
  parseProjectForm,
  parseSessionForm,
} from '@/lib/server/form-data/admin-forms'
import { projectValidation } from '@/lib/validations/project'
import { sessionValidation } from '@/lib/validations/session'

const SESSION = {
  name: 'Session',
  nameKo: '세션',
  type: 'Part Session',
  category: 'tech_talk',
  startAt: '2027-03-20T10:00',
  endAt: '2027-03-20T12:00',
  location: 'Room 501',
  locationKo: '501호',
  partId: '1',
  internalOpen: 'true',
  maxCapacity: '20',
  participantId: '[]',
  description: 'Description',
  descriptionKo: '설명',
  mainImage: '',
  contentImages: '[]',
}

const PROJECT = {
  name: 'Project',
  nameKo: '프로젝트',
  description: 'Summary',
  descriptionKo: '요약',
  content: 'Content',
  contentKo: '본문',
  generationId: '1',
  participants: '["user-1"]',
  repoUrl: '',
  demoUrl: '',
  tags: '[]',
  mainImage: '/project-default.png',
  contentImages: '["/project-default.png"]',
}

function form(values: Record<string, string | undefined>) {
  const formData = new FormData()
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) formData.set(name, value)
  }
  return formData
}

const issueFields = (
  error: { issues: { path: PropertyKey[] }[] } | undefined
) =>
  [...new Set((error?.issues ?? []).map(({ path }) => String(path[0])))].sort()

const flood = '*a* '.repeat(2_001)
const manyIds = (count: number) =>
  JSON.stringify(Array.from({ length: count }, (_, index) => `id-${index}`))

// 폼이 통과시킨 값을 서버가 거절하면 영어 문구가 나오고, 폼만 막으면 저장할 길이 없다. 두 규칙은 같아야 한다.
describe('form rules agree with the server schemas', () => {
  it.each<[string, Record<string, string | undefined>]>([
    ['a complete session', {}],
    ['blank text', { name: '  ', nameKo: '', location: '', locationKo: ' ' }],
    ['long titles', { name: 'a'.repeat(201), locationKo: '가'.repeat(201) }],
    ['titles at the limit', { name: 'a'.repeat(200) }],
    ['missing bodies', { description: '', descriptionKo: '' }],
    ['a body over the limit', { description: 'a'.repeat(100_001) }],
    ['an emphasis flood', { descriptionKo: flood }],
    ['no category', { category: undefined }],
    ['no part', { partId: undefined }],
    ['no dates', { startAt: '', endAt: '' }],
    ['an end before the start', { endAt: '2027-03-20T09:00' }],
    ['an end equal to the start', { endAt: '2027-03-20T10:00' }],
    ['dates out of range', { startAt: '1999-01-01T10:00' }],
    ['an end out of range', { endAt: '2101-01-02T10:00' }],
    ['zero capacity', { maxCapacity: '0' }],
    ['an empty capacity', { maxCapacity: '' }],
    ['a fractional capacity', { maxCapacity: '1.5' }],
    ['too large a capacity', { maxCapacity: '100001' }],
    ['the largest capacity', { maxCapacity: '100000' }],
    ['too many people', { participantId: manyIds(1_001) }],
    ['too many images', { contentImages: manyIds(101) }],
  ])('session: %s', (_label, overrides) => {
    const formData = form({ ...SESSION, ...overrides })
    expect(Object.keys(checkSessionForm(formData)).sort()).toEqual(
      issueFields(sessionValidation.safeParse(parseSessionForm(formData)).error)
    )
  })

  it.each<[string, Record<string, string | undefined>]>([
    ['a complete project', {}],
    ['blank text', { name: '', nameKo: ' ', description: '', contentKo: '' }],
    ['a long summary', { descriptionKo: '가'.repeat(2_001) }],
    ['an emphasis flood', { content: flood }],
    ['no participants', { participants: '[]' }],
    ['no images', { mainImage: '', contentImages: '[]' }],
    ['valid links', { repoUrl: 'https://github.com/gdg-yonsei/web' }],
    ['a link without a scheme', { repoUrl: 'github.com/gdg-yonsei/web' }],
    ['a script link', { demoUrl: 'javascript:alert(1)' }],
    ['a long link', { demoUrl: `https://a.example/${'a'.repeat(2_048)}` }],
  ])('project: %s', (_label, overrides) => {
    const formData = form({ ...PROJECT, ...overrides })
    expect(Object.keys(checkProjectForm(formData)).sort()).toEqual(
      issueFields(projectValidation.safeParse(parseProjectForm(formData)).error)
    )
  })

  it('lists problems in the order the fields appear on screen', () => {
    expect(
      Object.keys(
        checkSessionForm(form({ ...SESSION, description: '', nameKo: '' }))
      )
    ).toEqual(['nameKo', 'description'])
  })
})

describe('sessionNotes', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // 서울 시각으로 2027-03-20 11:00.
    vi.setSystemTime(new Date('2027-03-20T02:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  const keys = (
    values: Record<string, string | undefined>,
    options = { isNew: true, wasPublished: false }
  ) =>
    sessionNotes(form({ ...SESSION, ...values }), options).map(({ key }) => key)

  it('announces mail only when creating an open session that has not ended', () => {
    expect(keys({})).toEqual(['noteSessionMail'])
    expect(keys({ internalOpen: undefined })).toEqual([])
    expect(keys({ endAt: '' })).toEqual([])
    // 종료 시각은 서울 벽시계다. UTC로 비교하면 아직 끝나지 않은 것으로 잘못 본다.
    expect(keys({ endAt: '2027-03-20T10:59' })).toEqual([])
    expect(keys({}, { isNew: false, wasPublished: false })).toEqual([])
  })

  it('announces publication only when it changes', () => {
    const open = { displayOnWebsite: 'true', internalOpen: undefined }
    expect(keys(open)).toEqual(['noteSessionPublished'])
    expect(keys(open, { isNew: false, wasPublished: true })).toEqual([])
  })

  it('warns when the participants do not fit', () => {
    const [, note] = sessionNotes(
      form({ ...SESSION, maxCapacity: '1', participantId: '["a","b"]' }),
      { isNew: true, wasPublished: false }
    )
    expect(note).toEqual({
      key: 'noteOverCapacity',
      tone: 'warning',
      field: 'participantId',
      values: { participants: 2, capacity: 1 },
    })
  })

  it('reminds an ended session of missing photos and participants', () => {
    const ended = { startAt: '2027-03-20T08:00', endAt: '2027-03-20T09:00' }
    const editing = { isNew: false, wasPublished: false }
    expect(keys(ended, editing)).toEqual([
      'noteEndedNoImages',
      'noteEndedNoParticipants',
    ])
    expect(
      keys(
        { ...ended, contentImages: '["/a.png"]', participantId: '["a"]' },
        editing
      )
    ).toEqual([])
    expect(keys({}, editing)).toEqual([])
  })
})

describe('length of text with line breaks', () => {
  // 브라우저는 폼을 보낼 때 LF를 CRLF로 바꾸므로 서버는 줄바꿈을 두 글자로 센다.
  it('counts a line break as the server will', () => {
    const summary = (lines: number) => ({
      ...PROJECT,
      descriptionKo: 'a'.repeat(1_990) + '\n'.repeat(lines) + 'a',
    })
    expect(checkProjectForm(form(summary(4)))).toEqual({})
    expect(checkProjectForm(form(summary(5)))).toEqual({
      descriptionKo: { key: 'fieldTooLong', max: 2_000 },
    })
  })
})
