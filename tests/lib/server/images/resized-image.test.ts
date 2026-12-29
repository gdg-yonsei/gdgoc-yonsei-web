// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { users } from '@/db/schema/users'
import { transformedImageUrl } from '@/lib/image-url'
import { getTestDb, queryLog } from '@/tests/helpers/d1-test-db'

const { assets } = vi.hoisted(() => ({ assets: { fetch: vi.fn() } }))
vi.mock('cloudflare:workers', () => ({ env: { ASSETS: assets } }))
vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const SITE = 'https://gdgoc.yonsei.ac.kr'
const UPLOAD = 'https://image.gdgyonsei.moveto.kr/projects/a.webp'
const GITHUB = 'https://avatars.githubusercontent.com/u/123?v=4'
const GOOGLE = 'https://lh3.googleusercontent.com/a/ACg8ocKabc=s96-c'

type Sent = [
  url: string,
  init: RequestInit & { cf?: { image: Record<string, unknown> } },
]
const send = vi.fn<(...args: Sent) => Promise<Response>>()
const resizes = () => send.mock.calls.filter(([, init]) => init.cf)

let get: (path: string, init?: RequestInit) => Promise<Response>

beforeEach(async () => {
  // 있는 것으로 확인한 이미지를 isolate가 기억하므로 테스트마다 모듈을 새로 읽는다.
  vi.resetModules()
  const { resizedImage } = await import('@/lib/server/images/resized-image')
  get = (path, init) => resizedImage(new Request(SITE + path, init))

  vi.stubGlobal('fetch', send)
  send.mockReset().mockImplementation(async () => {
    return new Response('small', { headers: { 'content-type': 'image/avif' } })
  })
  assets.fetch
    .mockReset()
    .mockImplementation(async (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url)
      if (pathname === '/moved.png' && init?.redirect === 'manual') {
        return new Response(null, { status: 307 })
      }
      const exists = ['/project-default.png', '/moved.png'].includes(pathname)
      return new Response(null, { status: exists ? 200 : 404 })
    })
  const { db } = await getTestDb()
  await db.delete(users)
  await db.insert(users).values([
    // GitHub 사진의 쿼리는 저장된 값마다 다르다.
    {
      id: 'a',
      name: 'A',
      email: 'a@example.com',
      image: 'https://avatars.githubusercontent.com/u/123?s=200&v=4',
    },
    { id: 'b', name: 'B', email: 'b@example.com', image: GOOGLE },
  ])
})

describe('resizedImage', () => {
  it.each([
    [
      'a file of the site',
      '/project-default.png',
      `${SITE}/project-default.png`,
    ],
    ['an upload', UPLOAD, UPLOAD],
    ['the GitHub photo of a member', GITHUB, GITHUB],
    ['the Google photo of a member', GOOGLE, GOOGLE],
  ])('lets Cloudflare resize %s', async (_, src, source) => {
    const response = await get(transformedImageUrl(src, 640)!, {
      headers: { accept: 'image/avif,image/webp,*/*' },
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('small')
    expect(resizes()).toEqual([
      [
        source,
        {
          cf: {
            image: {
              width: 640,
              quality: 75,
              fit: 'scale-down',
              metadata: 'none',
              format: 'avif',
            },
          },
        },
      ],
    ])
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/avif',
      vary: 'Accept',
      'cache-control': 'public, max-age=2678400, must-revalidate',
      'content-security-policy':
        "script-src 'none'; frame-src 'none'; sandbox;",
      'x-content-type-options': 'nosniff',
    })
  })

  it.each([
    ['image/webp,*/*', 'webp'],
    ['*/*', undefined],
  ])('answers %s in a format the browser reads', async (accept, format) => {
    await get(transformedImageUrl(UPLOAD, 640)!, { headers: { accept } })
    expect(resizes()[0]![1].cf!.image.format).toBe(format)
  })

  // 변환은 원본과 크기의 조합마다 돈이 든다. 우리 화면이 만들지 않는 조합은 하나도 시키지 않는다.
  it.each([
    ['a width we do not use', { w: '641' }, 400],
    ['another quality', { q: '80' }, 400],
    ['an extra parameter', { n: '1' }, 400],
    ['another host', { url: 'https://attacker.example/a.png' }, 400],
    ['an upload address with a query', { url: `${UPLOAD}?n=1` }, 400],
    ['an upload address with a fragment', { url: `${UPLOAD}#1` }, 400],
    [
      'another spelling of an upload',
      { url: UPLOAD.replace('a.w', '%61.w') },
      400,
    ],
    ['a detour to an upload', { url: UPLOAD.replace('/a', '/x/../a') }, 400],
    [
      'an upload address with a user name',
      { url: UPLOAD.replace('image.', 'n1@image.') },
      400,
    ],
    [
      'an upload address with a password',
      { url: UPLOAD.replace('image.', 'n1:p@image.') },
      400,
    ],
    [
      'an upload address with a port',
      { url: UPLOAD.replace('.kr/', '.kr:443/') },
      400,
    ],
    [
      'an upload address in capitals',
      { url: UPLOAD.replace('image.', 'IMAGE.') },
      400,
    ],
    ['an upload address with an empty query', { url: `${UPLOAD}?` }, 400],
    [
      'an upload address with a doubled slash',
      { url: UPLOAD.replace('/a', '//a') },
      400,
    ],
    ['a site file with a doubled slash', { url: '/logos//a.png' }, 400],
    ['a site file that answers with a redirect', { url: '/moved.png' }, 404],
    ['another spelling of a site file', { url: '/project%2Ddefault.png' }, 400],
    ['a page or missing file of the site', { url: '/ko/opengraph-image' }, 404],
    [
      'a GitHub photo nobody here uses',
      { url: 'https://avatars.githubusercontent.com/u/124?v=4' },
      404,
    ],
    [
      'a GitHub address that matches any photo in a search',
      { url: 'https://avatars.githubusercontent.com/u/%25?v=4' },
      404,
    ],
    [
      'a Google photo nobody here uses',
      { url: 'https://lh3.googleusercontent.com/a/other=s96-c' },
      404,
    ],
  ])('does not resize %s', async (_, changes, status) => {
    const query = new URLSearchParams({
      url: UPLOAD,
      w: '640',
      q: '75',
      ...changes,
    })
    expect((await get(`/_next/image?${query.toString()}`)).status).toBe(status)
    expect(resizes()).toEqual([])
  })

  it('does not resize an upload that is not in the bucket', async () => {
    send.mockResolvedValue(new Response(null, { status: 404 }))
    expect((await get(transformedImageUrl(UPLOAD, 640)!)).status).toBe(404)
    expect(send).toHaveBeenCalledExactlyOnceWith(UPLOAD, {
      method: 'HEAD',
      redirect: 'manual',
    })
  })

  it('checks once that an image exists', async () => {
    await get(transformedImageUrl(UPLOAD, 640)!)
    await get(transformedImageUrl(UPLOAD, 750)!)
    expect(send).toHaveBeenCalledTimes(3)
  })

  // 번호를 지어내면 얼마든지 다른 주소를 만들 수 있다. 주소마다 DB를 읽으면 안 된다.
  it('reads the member photos once for many made-up addresses, and sees a new photo soon', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const photo = (id: number) =>
        transformedImageUrl(
          `https://avatars.githubusercontent.com/u/${id.toString()}?v=4`,
          64
        )!
      queryLog.length = 0
      for (let id = 1000; id < 1050; id++) {
        expect((await get(photo(id))).status).toBe(404)
      }
      expect(queryLog).toHaveLength(1)

      const { db } = await getTestDb()
      await db.insert(users).values({
        id: 'c',
        name: 'C',
        email: 'c@example.com',
        image: 'https://avatars.githubusercontent.com/u/1000?v=4',
      })
      vi.advanceTimersByTime(5_000)
      expect((await get(photo(1000))).status).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not pass on an answer that is not an image', async () => {
    send.mockImplementation(
      async () =>
        new Response('<script>', { headers: { 'content-type': 'text/html' } })
    )
    const response = await get(transformedImageUrl(UPLOAD, 640)!)
    expect([response.status, response.headers.get('location')]).toEqual([
      302,
      UPLOAD,
    ])
    expect(await response.text()).toBe('')
  })

  it('answers only reads', async () => {
    const response = await get(transformedImageUrl(UPLOAD, 640)!, {
      method: 'POST',
    })
    expect(response.status).toBe(405)
  })

  // 이 코드는 앱 밖에서 돈다. 던진 예외를 받아 줄 오류 화면이 없다.
  it('answers without an error page when the source cannot be reached', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    send.mockRejectedValue(new Error('network'))
    const own = await get(transformedImageUrl(UPLOAD, 640)!)
    expect([own.status, own.headers.get('location')]).toEqual([302, UPLOAD])
    expect((await get(transformedImageUrl(GOOGLE, 640)!)).status).toBe(502)
    expect(log).toHaveBeenCalledTimes(2)
  })

  // 다른 호스트로 돌려보내면 그 호스트가 방문자의 IP를 본다.
  it('sends only our own images back to the original when resizing fails', async () => {
    send.mockImplementation(async (_, init) =>
      init.cf ? new Response(null, { status: 415 }) : new Response(null)
    )
    const own = await get(transformedImageUrl(UPLOAD, 640)!)
    expect([own.status, own.headers.get('location')]).toEqual([302, UPLOAD])
    expect(own.headers.get('cache-control')).toBe('no-store')
    // 없으면 Cloudflare가 403으로 바꾼다.
    expect(own.headers.get('content-type')).toBe('text/plain')

    const photo = await get(transformedImageUrl(GOOGLE, 640)!)
    expect([photo.status, photo.headers.get('location')]).toEqual([502, null])
    expect(photo.headers.get('cache-control')).toBe('no-store')
  })
})
