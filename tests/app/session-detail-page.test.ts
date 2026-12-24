/** 세션 상세가 prerender 때의 공개 기준 시각을 이어 쓰지 않는지 확인한다. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const BUILD_HOUR = '2026-12-25T10:00:00.000Z'
const connection = vi.fn(async () => undefined)
const getSessionById = vi.fn()

vi.mock('next/server', () => ({ connection }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found')
  },
}))
vi.mock('@/lib/i18n/server', () => ({ getLocale: () => Promise.resolve('en') }))
vi.mock('@/lib/server/cache/session-visibility', () => ({
  getCachedSessionVisibilityBucket: () => Promise.resolve(BUILD_HOUR),
}))
vi.mock('@/lib/server/queries/public/sessions', () => ({
  getSessionById,
  getSessionArchive: () => Promise.resolve([]),
}))
vi.mock('@/app/components/site/session-detail/session-detail-view', () => ({
  default: () => null,
}))

const session = {
  name: 'Ended after the build',
  category: 'Tech Talk',
  startAt: new Date('2026-12-25T12:00:00Z'),
  part: { generation: { name: '12th' } },
}

async function title() {
  const { generateMetadata } =
    await import('@/app/(home)/[lang]/session/[generation]/[sessionId]/page')
  const metadata = await generateMetadata({
    params: Promise.resolve({
      lang: 'en',
      generation: '12th',
      sessionId: '00000000-0000-4000-8000-000000000000',
    }),
    searchParams: Promise.resolve({}),
  })
  return JSON.stringify(metadata.title)
}

describe('session detail page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows a session that ended after the build on the first request', async () => {
    getSessionById.mockImplementation((_id: string, bucket: string) =>
      Promise.resolve(bucket > BUILD_HOUR ? session : undefined)
    )
    vi.useFakeTimers({
      now: new Date('2026-12-25T06:30:00Z'),
      toFake: ['Date'],
    })
    try {
      // 서울 벽시계로 15:30이다.
      await expect(title()).resolves.toContain('Ended after the build')
      expect(getSessionById).toHaveBeenLastCalledWith(
        expect.any(String),
        '2026-12-25T15:00:00.000Z'
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps using the cached hour for a session that is already public', async () => {
    getSessionById.mockResolvedValue(session)
    await expect(title()).resolves.toContain('Ended after the build')
    expect(connection).not.toHaveBeenCalled()
  })

  it('answers not found when the session is not public now either', async () => {
    getSessionById.mockResolvedValue(undefined)
    await expect(title()).rejects.toThrow('not found')
  })
})
