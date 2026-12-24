import { readdirSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockRows } = vi.hoisted(() => ({
  mockRows: vi.fn<() => Promise<unknown[]>>(),
}))

vi.mock('@/db', () => {
  const chain = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    limit: () => mockRows(),
  }
  return { db: { select: () => chain } }
})

import { config, proxy } from '@/proxy'

const PROJECT_ID = '4ef0a326-52ec-4da5-b204-9a67c7332a0f'

function request(
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {}
) {
  return new NextRequest(`https://gdgoc.yonsei.ac.kr${path}`, {
    method: init.method ?? 'GET',
    headers: { 'accept-language': 'en', ...init.headers },
  })
}

describe('public route existence check', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRows.mockResolvedValue([])
  })

  it('rejects an unknown generation whatever Accept header the client sends', async () => {
    for (const accept of ['text/html', 'text/x-component', '*/*']) {
      const response = await proxy(
        request('/en/member/made-up', { headers: { accept } })
      )

      expect(response?.status, accept).toBe(404)
    }
  })

  it('rejects an unknown project for RSC requests and other methods', async () => {
    const path = `/en/project/25-26/${PROJECT_ID}`

    const rsc = await proxy(
      request(path, { headers: { accept: 'text/x-component', rsc: '1' } })
    )
    const post = await proxy(request(path, { method: 'POST' }))

    expect(rsc?.status).toBe(404)
    expect(post?.status).toBe(404)
  })

  it('lets existing generations and details through', async () => {
    mockRows.mockResolvedValue([{ id: 1 }])

    await expect(proxy(request('/ko/member/25-26'))).resolves.toBeUndefined()
    await expect(
      proxy(request(`/ko/project/25-26/${PROJECT_ID}`))
    ).resolves.toBeUndefined()
    await expect(
      proxy(
        request(`/ko/session/25-26/${PROJECT_ID}`, {
          headers: { accept: 'text/x-component' },
        })
      )
    ).resolves.toBeUndefined()
  })

  it('checks the generation of the static social image under a generation', async () => {
    for (const section of ['member', 'project', 'session']) {
      const response = await proxy(
        request(`/en/${section}/made-up/opengraph-image-1a2b3c.png`)
      )

      expect(response?.status, section).toBe(404)
    }

    mockRows.mockResolvedValue([{ id: 1 }])

    for (const section of ['member', 'project', 'session']) {
      await expect(
        proxy(request(`/en/${section}/25-26/opengraph-image-1a2b3c.png`)),
        section
      ).resolves.toBeUndefined()
    }
  })

  it('checks the item of generated social image URLs', async () => {
    const image = 'opengraph-image-1a2b3c/abc123'

    const missing = await proxy(
      request(`/en/project/25-26/${PROJECT_ID}/${image}`)
    )
    const malformed = await proxy(
      request(`/en/session/25-26/${'x'.repeat(4000)}/${image}`)
    )

    expect(missing?.status).toBe(404)
    expect(malformed?.status).toBe(404)
    // 형식이 틀린 id는 DB를 조회하지 않고 거절한다.
    expect(mockRows).toHaveBeenCalledTimes(1)

    mockRows.mockResolvedValue([{ id: PROJECT_ID }])

    await expect(
      proxy(request(`/en/project/25-26/${PROJECT_ID}/${image}`))
    ).resolves.toBeUndefined()
  })

  it('redirects an upper-case id to its canonical lower-case URL', async () => {
    mockRows.mockResolvedValue([{ id: PROJECT_ID }])

    const response = await proxy(
      request(`/en/project/25-26/${PROJECT_ID.toUpperCase()}?ref=1`)
    )

    expect(response?.status).toBe(308)
    expect(response?.headers.get('location')).toBe(
      `https://gdgoc.yonsei.ac.kr/en/project/25-26/${PROJECT_ID}?ref=1`
    )
    expect(mockRows).not.toHaveBeenCalled()
  })

  it('keeps hub pages and unrelated paths out of the check', async () => {
    await expect(proxy(request('/en/member'))).resolves.toBeUndefined()
    await expect(proxy(request('/en/calendar'))).resolves.toBeUndefined()
    expect(mockRows).not.toHaveBeenCalled()
  })
})

describe('unlocalized prefixes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRows.mockResolvedValue([{ id: 1 }])
  })

  it('does not let /api, /auth or /fonts stand in for a language', async () => {
    for (const path of [
      '/fonts/member/made-up',
      '/auth/project/x/4ef0a326-52ec-4da5-b204-9a67c7332a0f',
      '/api/session/25-26',
      '/api/member/25-26/opengraph-image-1a2b3c.png',
      '/api/calendar',
      '/auth/privacy-policy',
      '/fonts/project',
      '/_next/member/made-up',
      '/_next/calendar',
    ]) {
      const response = await proxy(request(path))

      expect(response?.status, path).toBe(404)
    }
    expect(mockRows).not.toHaveBeenCalled()
  })

  it('sends the bare /api and /auth paths through locale routing', async () => {
    for (const path of ['/api', '/auth']) {
      const response = await proxy(request(path))

      expect(response?.status, path).toBe(307)
      expect(response?.headers.get('location'), path).toBe(
        `https://gdgoc.yonsei.ac.kr/en${path}`
      )
    }
  })

  it('still passes real unlocalized routes', async () => {
    for (const path of [
      '/api/auth/get-session',
      '/api/admin/projects/main-image',
      '/api/mcp',
      '/auth/sign-in',
      '/auth/mcp-consent',
      '/fonts/pretendard/pretendard-subset.0.woff2',
    ]) {
      const response = await proxy(request(path))

      expect(response?.headers.get('x-middleware-next'), path).toBe('1')
    }
  })

  it('covers every page folder under the localized root', async () => {
    const folders = readdirSync('app/(home)/[lang]', { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
      .map((entry) => entry.name)

    for (const folder of folders) {
      const response = await proxy(request(`/api/${folder}`))

      expect(response?.status, folder).toBe(404)
      expect(config.matcher[1], folder).toMatch(new RegExp(`[(|]${folder}[|)]`))
    }
  })
})
