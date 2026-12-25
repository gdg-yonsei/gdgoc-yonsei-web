import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  findSession,
  findPart,
  canAccessGeneration,
  dbDelete,
  dbUpdate,
  dbRegister,
  runAfterResponse,
} = vi.hoisted(() => ({
  findSession: vi.fn(),
  findPart: vi.fn(),
  canAccessGeneration: vi.fn(),
  dbDelete: vi.fn(),
  dbUpdate: vi.fn(),
  dbRegister: vi.fn(),
  runAfterResponse: vi.fn(),
}))

vi.mock('@/db', () => ({
  db: {
    query: {
      sessions: { findFirst: findSession },
      parts: { findFirst: findPart },
    },
    delete: dbDelete,
    update: dbUpdate,
    // 정원 확인과 등록은 한 문장이다. session-registration.test.ts가 D1로 확인한다.
    insert: () => ({ select: () => ({ returning: dbRegister }) }),
    select: () => ({ from: () => ({ where: () => undefined }) }),
  },
}))
vi.mock('@/lib/server/after-response', () => ({ runAfterResponse }))
const r2 = vi.hoisted(() => ({
  headImage: vi.fn(),
  readImageHead: vi.fn(),
  copyImage: vi.fn(),
}))
// 저장 확인은 업로드 기록의 만료를 미루고 복사본을 기록한다. 기록과 정리는 upload-lifecycle.test.ts와
// image-copy-on-save.test.ts가 실제 DB로 검증한다.
vi.mock('@/lib/server/uploads/upload-records', () => ({
  holdUploadsForSave: vi.fn(async () => []),
  recordImageCopies: vi.fn(async () => undefined),
}))
vi.mock('@/lib/server/storage/r2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/storage/r2')>()),
  ...r2,
}))
vi.mock('@/lib/server/env', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/env')>()),
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))

vi.mock('@/lib/server/services/admin/authorize', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/lib/server/services/admin/authorize')
  >()),
  canAccessGeneration,
}))

vi.mock('@/lib/server/cache', () => ({
  invalidateSessionPublicCache: vi.fn(),
}))
vi.mock('@/lib/server/services/admin/cache-context', () => ({
  getGenerationNameForPartId: vi.fn(async () => 'gen'),
  getSessionCacheContext: vi.fn(async () => ({ generationName: 'gen' })),
}))

import {
  createSession,
  deleteSession,
  getSessionDetail,
  getViewableSession,
  registerForSession,
  removeSessionParticipant,
  unregisterFromSession,
  updateSession,
} from '@/lib/server/services/admin/sessions'
import type { Actor } from '@/lib/server/services/admin/types'

const SID = '00000000-0000-4000-8000-000000000000'
const core: Actor = {
  userId: 'core',
  role: 'CORE',
  scopes: ['gyms:read', 'gyms:write', 'gyms:admin'],
  via: 'mcp',
}

beforeEach(() => {
  vi.clearAllMocks()
  canAccessGeneration.mockResolvedValue(true)
})

describe('sessions service', () => {
  it('returns NOT_FOUND for an unknown session', async () => {
    findSession.mockResolvedValue(undefined)
    await expect(updateSession(core, SID, {})).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })

  it('returns NOT_FOUND for a malformed session id', async () => {
    await expect(updateSession(core, 'nope', {})).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
    expect(findSession).not.toHaveBeenCalled()
  })

  it('forbids CORE from editing another generation session', async () => {
    findSession.mockResolvedValue({
      id: SID,
      authorId: 'x',
      part: { generationsId: 9 },
    })
    canAccessGeneration.mockResolvedValue(false)
    await expect(updateSession(core, SID, {})).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(canAccessGeneration).toHaveBeenCalledWith(core, 9)
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('forbids delete with a write-only token', async () => {
    const writer: Actor = { ...core, scopes: ['gyms:read', 'gyms:write'] }
    await expect(deleteSession(writer, SID)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(dbDelete).not.toHaveBeenCalled()
  })

  it('forbids MEMBER from removing participants of a session they did not write', async () => {
    findSession.mockResolvedValue({
      id: SID,
      authorId: 'someone',
      part: { generationsId: 1 },
    })
    const member: Actor = { ...core, userId: 'me', role: 'MEMBER' }
    await expect(
      removeSessionParticipant(member, SID, 'victim')
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
    expect(dbDelete).not.toHaveBeenCalled()
  })

  it('reports CONFLICT when already registered', async () => {
    findSession.mockResolvedValue({
      id: SID,
      internalOpen: true,
      publicOpen: false,
      endAt: new Date('2999-01-01T00:00:00Z'),
      userToSession: [{ userId: 'core' }],
      author: null,
    })
    await expect(registerForSession(core, SID)).resolves.toEqual({
      ok: false,
      code: 'CONFLICT',
      message: 'Already registered',
    })
  })

  it('notifies the author once when the same user registers again and again', async () => {
    // 신청과 취소를 되풀이해 작성자에게 메일을 계속 보내게 만들 수 없어야 한다.
    findSession.mockResolvedValue({
      id: SID,
      authorId: 'author',
      internalOpen: true,
      publicOpen: false,
      endAt: new Date('2999-01-01T00:00:00Z'),
      userToSession: [],
    })
    dbRegister.mockResolvedValue([{ userId: 'repeater' }])
    dbDelete.mockReturnValue({ where: vi.fn(async () => undefined) })
    const member: Actor = { ...core, userId: 'repeater', role: 'MEMBER' }

    for (let round = 0; round < 3; round++) {
      await expect(registerForSession(member, SID)).resolves.toMatchObject({
        ok: true,
      })
      await expect(unregisterFromSession(member, SID)).resolves.toMatchObject({
        ok: true,
      })
    }
    expect(dbRegister).toHaveBeenCalledTimes(3)
    expect(runAfterResponse).toHaveBeenCalledTimes(1)

    // 다른 사람의 신청은 따로 알린다.
    await registerForSession({ ...member, userId: 'someone-else' }, SID)
    expect(runAfterResponse).toHaveBeenCalledTimes(2)
  })

  it('lets the author edit their own session outside their current generations', async () => {
    findSession.mockResolvedValue({
      id: SID,
      authorId: 'core',
      part: { generationsId: 9 },
    })
    canAccessGeneration.mockResolvedValue(false)
    const result = await updateSession(core, SID, {})
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('refuses a part outside the generation the web form was opened in', async () => {
    findPart.mockResolvedValue({ generationsId: 5, name: 'Web' })
    const result = await createSession(
      core,
      {
        name: 'S',
        nameKo: '에스',
        description: 'd',
        descriptionKo: 'ㄷ',
        mainImage: null,
        contentImages: [],
        location: 'L',
        locationKo: '엘',
        maxCapacity: 10,
        internalOpen: false,
        publicOpen: false,
        startAt: new Date('2027-01-01T10:00:00Z'),
        endAt: new Date('2027-01-01T12:00:00Z'),
        partId: '3',
        participantId: [],
        type: 'Part Session',
        category: 'tech_talk',
        displayOnWebsite: true,
      },
      { expectedGenerationId: 4 }
    )
    expect(result).toEqual({
      ok: false,
      code: 'VALIDATION',
      message:
        'The selected part does not belong to the current generation scope.',
    })
  })

  it('refuses to store an upload URL whose object is not an image', async () => {
    // 브라우저가 R2로 바로 올리므로 URL 모양이 맞아도 내용은 이미지가 아닐 수 있다.
    r2.headImage.mockResolvedValue({ ContentLength: 100, ETag: '"e"' })
    r2.readImageHead.mockResolvedValue(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))
    const input = {
      name: 'S',
      nameKo: '에스',
      description: 'd',
      descriptionKo: 'ㄷ',
      mainImage: 'https://cdn.example/sessions/installer.png',
      contentImages: [],
      location: 'L',
      locationKo: '엘',
      maxCapacity: 10,
      internalOpen: false,
      publicOpen: false,
      startAt: new Date('2027-01-01T10:00:00Z'),
      endAt: new Date('2027-01-01T12:00:00Z'),
      partId: '3',
      participantId: [],
      type: 'Part Session',
      category: 'tech_talk',
      displayOnWebsite: true,
    }
    await expect(createSession(core, input)).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(findPart).not.toHaveBeenCalled()

    findSession.mockResolvedValue({
      id: SID,
      authorId: 'core',
      mainImage: '/session-default.png',
      images: [],
      part: { generationsId: 1 },
    })
    await expect(updateSession(core, SID, input)).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(dbUpdate).not.toHaveBeenCalled()
  })

  it('requires the gyms:write scope to register or unregister', async () => {
    const reader: Actor = { ...core, scopes: ['gyms:read'] }
    await expect(registerForSession(reader, SID)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    await expect(unregisterFromSession(reader, SID)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(findSession).not.toHaveBeenCalled()
  })
})

describe('session detail access', () => {
  const user = (id: string) => ({
    id,
    name: id,
    firstName: null,
    lastName: null,
    firstNameKo: null,
    lastNameKo: null,
    image: null,
    email: `${id}@example.com`,
  })
  const stored = (overrides: Record<string, unknown> = {}) => ({
    id: SID,
    name: 'Talk',
    nameKo: '토크',
    description: 'Agenda',
    descriptionKo: '안건',
    mainImage: 'https://cdn.example/sessions/main.png',
    images: ['https://cdn.example/sessions/a.png'],
    location: 'Room',
    locationKo: '방',
    maxCapacity: 10,
    internalOpen: false,
    publicOpen: false,
    startAt: new Date('2999-01-01T00:00:00Z'),
    endAt: new Date('2999-01-01T02:00:00Z'),
    partId: 3,
    type: 'Part Session',
    category: 'tech_talk',
    displayOnWebsite: false,
    authorId: 'author',
    author: user('author'),
    part: { id: 3, name: 'Web', generationsId: 9, generation: { name: '9th' } },
    userToSession: [
      { userId: 'attendee', user: user('attendee') },
      { userId: 'other', user: user('other') },
    ],
    ...overrides,
  })
  const outsider: Actor = {
    userId: 'outsider',
    role: 'MEMBER',
    scopes: ['gyms:read'],
    via: 'mcp',
  }

  beforeEach(() => {
    // 요청자는 이 세션의 기수(9)에 속하지 않는다.
    canAccessGeneration.mockResolvedValue(false)
  })

  it('refuses a closed session of a generation the caller does not belong to', async () => {
    findSession.mockResolvedValue(stored())
    await expect(getSessionDetail(outsider, SID)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
    expect(canAccessGeneration).toHaveBeenCalledWith(outsider, 9)
  })

  it('refuses an open session of another generation once it has ended', async () => {
    findSession.mockResolvedValue(
      stored({ internalOpen: true, endAt: new Date('2000-01-01T00:00:00Z') })
    )
    await expect(getSessionDetail(outsider, SID)).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    })
  })

  it('gives only what registration needs for an open session of another generation', async () => {
    findSession.mockResolvedValue(stored({ internalOpen: true }))
    const result = await getSessionDetail(outsider, SID)
    expect(result).toMatchObject({
      ok: true,
      data: {
        access: 'registration',
        id: SID,
        name: 'Talk',
        description: 'Agenda',
        locationKo: '방',
        maxCapacity: 10,
        participantCount: 2,
        part: { id: 3, generationId: 9, generationName: '9th' },
      },
    })
    // 참가자 명단, 작성자, 이미지는 어디에도 없어야 한다.
    const text = JSON.stringify(result)
    for (const hidden of ['attendee', 'other', 'author', 'sessions/']) {
      expect(text).not.toContain(hidden)
    }
  })

  it.each([
    ['the author', 'author'],
    ['a participant', 'attendee'],
  ])('gives %s the whole session', async (_who, userId) => {
    findSession.mockResolvedValue(stored())
    const result = await getSessionDetail({ ...outsider, userId }, SID)
    expect(result).toMatchObject({
      ok: true,
      data: {
        access: 'full',
        participants: [{ id: 'attendee' }, { id: 'other' }],
        author: { id: 'author' },
      },
    })
    // 연락처는 상세에 넣지 않는다.
    expect(JSON.stringify(result)).not.toContain('@example.com')
  })

  it('gives the whole session to someone who can access its generation', async () => {
    canAccessGeneration.mockResolvedValue(true)
    findSession.mockResolvedValue(stored())
    await expect(getSessionDetail(outsider, SID)).resolves.toMatchObject({
      ok: true,
      data: { access: 'full', participants: [{ id: 'attendee' }, {}] },
    })
  })

  it('hands web pages the stored row only with full access', async () => {
    findSession.mockResolvedValue(stored({ publicOpen: true }))
    const limited = await getViewableSession(outsider, SID)
    expect(limited).toMatchObject({
      ok: true,
      data: { access: 'registration' },
    })
    expect(JSON.stringify(limited)).not.toContain('attendee')

    const full = await getViewableSession({ ...outsider, userId: 'other' }, SID)
    expect(full).toMatchObject({
      ok: true,
      data: { access: 'full', session: { userToSession: [{}, {}] } },
    })
  })

  it('reports NOT_FOUND for an unknown session', async () => {
    findSession.mockResolvedValue(undefined)
    await expect(getSessionDetail(outsider, SID)).resolves.toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    })
  })
})
