// @vitest-environment node

import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { env } from 'cloudflare:workers'
import { createSocialImageResponse } from '@/lib/seo/social-image'
import { openWorkerBindings } from '@/tests/helpers/worker-bindings'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }))

Object.assign(env, await openWorkerBindings())

describe('social image renderer', () => {
  it('emits a compressed 1200×630 JPEG with cache headers', async () => {
    const response = await createSocialImageResponse({
      title: '한글 제목이 선명하게 표시되는 GDGoC Yonsei 기술 세션',
      generation: '4th',
      category: '기술 세션',
      date: '2026. 8. 14.',
      representativeImage: null,
      version: 'updated-at-version',
      locale: 'ko',
    })
    const jpeg = Buffer.from(await response.arrayBuffer())
    const metadata = await sharp(jpeg).metadata()

    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toContain('immutable')
    expect(jpeg.byteLength).toBeLessThanOrEqual(750 * 1024)
    expect(metadata).toMatchObject({
      format: 'jpeg',
      width: 1200,
      height: 630,
    })
  })

  it('draws fallback cards on the GDG stage with halftone brackets', async () => {
    const response = await createSocialImageResponse({
      title: 'Stage card',
      generation: '25-26',
      category: 'Tech Talk',
      date: 'Nov 4, 2025',
      representativeImage: null,
      version: 'stage-card',
      locale: 'en',
    })
    const { data, info } = await sharp(
      Buffer.from(await response.arrayBuffer())
    )
      .raw()
      .toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const index = (y * info.width + x) * info.channels
      return [data[index]!, data[index + 1]!, data[index + 2]!] as const
    }

    const [r, g, b] = pixel(8, 8)
    expect(Math.max(r, g, b)).toBeLessThan(48)
    expect(Math.abs(b - r)).toBeLessThan(10)

    let colourful = 0
    for (let x = 700; x < 1190; x += 7) {
      for (let y = 100; y < 560; y += 7) {
        const [pr, pg, pb] = pixel(x, y)
        if (Math.max(pr, pg, pb) - Math.min(pr, pg, pb) > 80) colourful += 1
      }
    }
    expect(colourful).toBeGreaterThan(50)
  })

  it('darkens light photos enough behind the meta line to read it', async () => {
    const response = await createSocialImageResponse({
      title: 'Photo card',
      generation: '25-26',
      category: 'Project',
      date: '',
      representativeImage: '/default-image.png',
      version: 'photo-contrast',
      locale: 'en',
    })
    const { data, info } = await sharp(
      Buffer.from(await response.arrayBuffer())
    )
      .raw()
      .toBuffer({ resolveWithObject: true })
    const index = (398 * info.width + 40) * info.channels

    // 메타 문구(#b4b4b4, 26px bold)는 대비 ≥3:1이 필요하다. 배경값 ≤70이면 약 4.5:1이다.
    expect(
      Math.max(data[index]!, data[index + 1]!, data[index + 2]!)
    ).toBeLessThan(70)
  })

  it.runIf(process.env.RUN_SOCIAL_IMAGE_INTEGRATION === 'true')(
    'renders an allowlisted production R2 representative photograph',
    async () => {
      const content = {
        title: 'Representative image integration test',
        generation: '4th',
        category: 'Tech Talk',
        date: 'Aug 14, 2026',
        version: 'r2-integration',
        locale: 'en' as const,
      }
      const [photoResponse, fallbackResponse] = await Promise.all([
        createSocialImageResponse({
          ...content,
          representativeImage:
            'https://image.gdgyonsei.moveto.kr/sessions/c0d03088-ae47-4028-90bd-99fee2de7ebb.png',
        }),
        createSocialImageResponse({
          ...content,
          representativeImage: null,
        }),
      ])
      const photo = Buffer.from(await photoResponse.arrayBuffer())
      const fallback = Buffer.from(await fallbackResponse.arrayBuffer())
      const metadata = await sharp(photo).metadata()

      expect(createHash('sha256').update(photo).digest('hex')).not.toBe(
        createHash('sha256').update(fallback).digest('hex')
      )
      expect(photo.byteLength).toBeLessThanOrEqual(750 * 1024)
      expect(metadata).toMatchObject({
        format: 'jpeg',
        width: 1200,
        height: 630,
      })

      console.info(
        `Production R2 OG JPEG: ${photo.byteLength} bytes, ${metadata.width}×${metadata.height}`
      )
    }
  )
})

describe('social image source download', () => {
  const content = {
    title: 'Source limit',
    generation: '25-26',
    category: 'Project',
    date: 'Nov 4, 2025',
    representativeImage:
      'https://image.gdgyonsei.moveto.kr/projects/4ef0a326-52ec-4da5-b204-9a67c7332a0f.png',
    version: 'source-limit',
    locale: 'en' as const,
  }
  const CHUNK_BYTES = 1024 * 1024

  afterEach(() => vi.unstubAllGlobals())

  /** Content-Length 없이 1MB씩 64MB를 내보내는 본문. gzip 폭탄처럼 헤더로는 크기를 알 수 없다. */
  function oversizedImageResponse() {
    const state = { chunks: 0, cancelled: false }
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (state.chunks === 64) {
            controller.close()
            return
          }
          state.chunks += 1
          controller.enqueue(new Uint8Array(CHUNK_BYTES))
        },
        cancel() {
          state.cancelled = true
        },
      },
      { highWaterMark: 0 }
    )
    const response = new Response(body, {
      headers: { 'content-type': 'image/png' },
    })
    return { response, state }
  }

  it('stops reading a source once the decoded bytes pass 10 MB', async () => {
    const sources = [oversizedImageResponse(), oversizedImageResponse()]
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sources[0]!.response)
      .mockResolvedValueOnce(sources[1]!.response)
    vi.stubGlobal('fetch', fetchMock)

    const response = await createSocialImageResponse(content)

    // 변환 URL과 원본 모두 상한에서 끊기고, 카드는 대표 이미지 없이 그려진다.
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const { state } of sources) {
      expect(state.cancelled).toBe(true)
      expect(state.chunks).toBeLessThanOrEqual(12)
    }
  })

  it('does not hand the source to the framework fetch cache', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('not found', { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)

    await createSocialImageResponse(content)

    expect(fetchMock).toHaveBeenCalled()
    for (const [, init] of fetchMock.mock.calls as [unknown, RequestInit][]) {
      expect(init.cache).toBe('no-store')
    }
  })

  it('releases the body of a response it rejects', async () => {
    const rejected = oversizedImageResponse()
    const tooLarge = new Response(rejected.response.body, {
      headers: {
        'content-type': 'image/png',
        'content-length': String(200 * 1024 * 1024),
      },
    })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('nope', { status: 415 }))
        .mockResolvedValueOnce(tooLarge)
    )

    await createSocialImageResponse(content)

    expect(rejected.state.cancelled).toBe(true)
    expect(rejected.state.chunks).toBeLessThanOrEqual(1)
  })
})
