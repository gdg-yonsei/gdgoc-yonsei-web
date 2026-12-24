import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetSessionContent, mockGetProjectContent, mockCreateResponse } =
  vi.hoisted(() => ({
    mockGetSessionContent: vi.fn(),
    mockGetProjectContent: vi.fn(),
    mockCreateResponse: vi.fn(),
  }))

vi.mock('@/lib/seo/social-image-data', () => ({
  getSessionSocialImageContent: mockGetSessionContent,
  getProjectSocialImageContent: mockGetProjectContent,
  getSocialImageAlt: () => 'alt',
}))
vi.mock('@/lib/seo/social-image', () => ({
  createSocialImageResponse: mockCreateResponse,
}))

import {
  generateProjectSocialImageMetadata,
  generateSessionSocialImageMetadata,
  renderProjectSocialImage,
  renderSessionSocialImage,
} from '@/lib/seo/social-image-routes'

const content = { version: 'v1' }

describe('social image routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCreateResponse.mockResolvedValue(new Response('jpeg'))
  })

  it('lists one versioned image for an existing item', async () => {
    mockGetSessionContent.mockResolvedValue(content)
    mockGetProjectContent.mockResolvedValue(content)

    await expect(
      generateSessionSocialImageMetadata({
        lang: 'ko',
        generation: '25-26',
        sessionId: 's',
      })
    ).resolves.toMatchObject([{ id: 'v1', alt: 'alt' }])
    await expect(
      generateProjectSocialImageMetadata({
        lang: 'en',
        generation: '25-26',
        projectId: 'p',
      })
    ).resolves.toMatchObject([{ id: 'v1', alt: 'alt' }])
  })

  it('lists no image for a missing item, so every image URL under it answers 404', async () => {
    mockGetSessionContent.mockResolvedValue(null)
    mockGetProjectContent.mockResolvedValue(null)

    await expect(
      generateSessionSocialImageMetadata({
        lang: 'en',
        generation: 'made-up',
        sessionId: 's',
      })
    ).resolves.toEqual([])
    await expect(
      generateProjectSocialImageMetadata({
        lang: 'en',
        generation: 'made-up',
        projectId: 'p',
      })
    ).resolves.toEqual([])
  })

  it('lists no image under a path whose first segment is not a language', async () => {
    await expect(
      generateProjectSocialImageMetadata({
        lang: 'fonts',
        generation: '25-26',
        projectId: 'p',
      })
    ).resolves.toEqual([])
    await expect(
      generateSessionSocialImageMetadata({
        lang: 'api',
        generation: '25-26',
        sessionId: 's',
      })
    ).resolves.toEqual([])
    expect(mockGetProjectContent).not.toHaveBeenCalled()
    expect(mockGetSessionContent).not.toHaveBeenCalled()
  })

  it('answers 404 without rendering when the item is gone', async () => {
    mockGetSessionContent.mockResolvedValue(null)
    mockGetProjectContent.mockResolvedValue(null)

    const session = await renderSessionSocialImage(
      Promise.resolve({ lang: 'en', generation: 'g', sessionId: 's' }),
      Promise.resolve('v1')
    )
    const project = await renderProjectSocialImage(
      Promise.resolve({ lang: 'en', generation: 'g', projectId: 'p' }),
      Promise.resolve('v1')
    )

    expect(session.status).toBe(404)
    expect(project.status).toBe(404)
    expect(mockCreateResponse).not.toHaveBeenCalled()
  })
})
