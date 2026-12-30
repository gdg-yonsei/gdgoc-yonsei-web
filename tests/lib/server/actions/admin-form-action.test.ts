import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/admin-i18n/messages/en'
import { ko } from '@/lib/admin-i18n/messages/ko'
import { runAdminFormAction } from '@/lib/server/actions/admin-form-action'
import { fail, type ServiceErrorCode } from '@/lib/server/services/admin/types'

const { getAdminLocale, forbidden } = vi.hoisted(() => ({
  getAdminLocale: vi.fn(),
  forbidden: vi.fn(() => {
    throw new Error('403')
  }),
}))
vi.mock('next/navigation', () => ({ forbidden, redirect: vi.fn() }))
vi.mock('@/lib/admin-i18n/server', async () => {
  const { getAdminMessages } =
    await vi.importActual<typeof import('@/lib/admin-i18n')>('@/lib/admin-i18n')
  return { getAdminLocale, getAdminMessages, getLocalizedAdminPath: vi.fn() }
})
vi.mock('@/lib/server/admin-generation-scope', () => ({
  resolveAdminGenerationScope: vi.fn(),
}))
vi.mock('@/lib/server/services/admin/web-actor', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWebActor: async () => ({ userId: 'u1', role: 'LEAD' }),
}))

function save(
  failure: ReturnType<typeof fail>,
  { isRecordForm = true }: { isRecordForm?: boolean } = {}
) {
  return runAdminFormAction({
    run: async () => failure,
    redirectTo: '/admin/sessions',
    isRecordForm,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  getAdminLocale.mockResolvedValue('ko')
})

describe('runAdminFormAction for the session and project forms', () => {
  it.each<[ServiceErrorCode, keyof typeof ko]>([
    ['NOT_FOUND', 'recordNotFound'],
    ['CONFLICT', 'recordChangedElsewhere'],
    ['RATE_LIMITED', 'recordTooManySaves'],
    ['INTERNAL', 'recordSaveFailed'],
  ])('writes %s in the language of the screen', async (code, key) => {
    expect(await save(fail(code, 'English'))).toEqual({ error: ko[key] })
    getAdminLocale.mockResolvedValue('en')
    expect(await save(fail(code, 'English'))).toEqual({ error: en[key] })
  })

  it('puts a rejected image next to its field and keeps the text of errors it does not know', async () => {
    const failure = fail('VALIDATION', 'Invalid', {
      mainImage: ['Image was not uploaded'],
      partId: ['Part does not exist'],
      'contentImages.3': ['Image URL is too long'],
    })
    expect(await save(failure)).toEqual({
      error: ko.recordNotSaved,
      fieldErrors: {
        mainImage: ko.recordImageRejected,
        partId: 'Part does not exist',
        contentImages: 'Image URL is too long',
      },
    })
  })

  it('still answers a permission failure with 403', async () => {
    await expect(save(fail('FORBIDDEN', 'No'))).rejects.toThrow('403')
  })

  it('leaves the other admin forms as they were', async () => {
    expect(
      await save(fail('NOT_FOUND', 'Part not found'), { isRecordForm: false })
    ).toEqual({ error: 'Part not found' })
  })
})
