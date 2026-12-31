// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// 가짜 @/db가 쓰므로 @/db를 읽는 모듈보다 먼저 불러온다.
import { emptyTables, getTestDb } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const r2 = vi.hoisted(() => ({
  presignSizedImageUpload: vi.fn(async () => 'https://r2.example/put'),
  headImage: vi.fn(),
  readImageHead: vi.fn(),
  isPreconditionFailed: () => false,
}))
vi.mock('@/lib/server/storage/r2', () => r2)
vi.mock('@/lib/server/env', () => ({
  getImageEnv: () => ({ NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/' }),
}))
vi.mock('@/lib/server/env-core', () => ({
  getAuthEnv: () => ({ BETTER_AUTH_URL: 'https://gyms.example' }),
}))
vi.mock('@/lib/server/after-response', () => ({ runAfterResponse: vi.fn() }))
const { getAuthSession } = vi.hoisted(() => ({ getAuthSession: vi.fn() }))
vi.mock('@/auth', () => ({ getAuthSession }))
vi.mock('@/lib/admin-i18n/server', () => ({ getAdminLocale: async () => 'en' }))
vi.mock('next/navigation', () => ({
  forbidden: vi.fn(),
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`)
  },
}))

import { renderToStaticMarkup } from 'react-dom/server'
import ImageUploadPage from '@/app/(admin)/auth/image-upload/page'
import { mcpImageUpload } from '@/db/schema/mcp-image-upload'
import { users } from '@/db/schema/users'
import {
  getImageUploadLink,
  imageUploadReturnPath,
  listUploadedImages,
} from '@/lib/server/services/admin/images/upload-link'
import { presignWebImageUploads } from '@/lib/server/services/admin/images/web-upload'
import type { Actor } from '@/lib/server/services/admin/types'

type Role = (typeof users.$inferInsert)['role'] & string

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const { db } = await getTestDb()

const actor = (userId: string, role: Role = 'CORE'): Actor => ({
  userId,
  role,
  scopes: ['gyms:read', 'gyms:write'],
  via: 'mcp',
})

async function createUser(role: Role = 'CORE'): Promise<string> {
  const id = crypto.randomUUID()
  await db.insert(users).values({
    id,
    name: 'Uploader',
    email: `${id}@example.com`,
    role,
  })
  return id
}

/** 웹 화면이 하는 것처럼 업로드 주소를 발급받고 객체 키를 돌려준다. */
async function upload(userId: string, prefix: string, count = 1) {
  const result = await presignWebImageUploads(
    { userId },
    prefix,
    Array.from({ length: count }, () => ({
      fileName: 'a.png',
      type: 'image/png',
      size: 100,
    }))
  )
  if (!result.ok) throw new Error(result.code)
  return result.data.map(({ fileName }) => fileName)
}

async function listed(
  who: Actor,
  target: 'sessions' | 'projects' | 'users',
  since?: string
) {
  const result = await listUploadedImages(who, { target, since })
  if (!result.ok) throw new Error(result.code)
  return result.data as {
    images: { url: string; objectKey: string; uploadedAt: string }[]
    unfinished: number
    olderNotListed: boolean
  }
}
const keys = (result: { images: { objectKey: string }[] }) =>
  result.images.map(({ objectKey }) => objectKey)

beforeEach(() => {
  r2.headImage.mockResolvedValue({ ContentLength: 100, ETag: '"e"' })
  r2.readImageHead.mockResolvedValue(PNG)
})
afterEach(async () => {
  vi.clearAllMocks()
  await emptyTables()
})

describe('getImageUploadLink', () => {
  it('points at the upload page on the configured site', async () => {
    const result = await getImageUploadLink(actor('u'), {
      target: 'sessions',
    })
    expect(result).toMatchObject({
      ok: true,
      data: {
        uploadUrl: 'https://gyms.example/auth/image-upload?target=sessions',
      },
    })
  })

  it('is refused for a target the role cannot create', async () => {
    expect(
      await getImageUploadLink(actor('u', 'MEMBER'), { target: 'sessions' })
    ).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})

describe('listUploadedImages', () => {
  it('returns what the user uploaded for the target, in the order it was picked', async () => {
    const userId = await createUser()
    const first = await upload(userId, 'sessions', 3)
    const second = await upload(userId, 'sessions')
    await upload(userId, 'projects')

    const result = await listed(actor(userId), 'sessions')
    expect(keys(result)).toEqual([...first, ...second])
    expect(result.images[0]!.url).toBe(`https://cdn.example/${first[0]}`)
    expect(result.unfinished).toBe(0)
  })

  it('never returns the uploads of someone else', async () => {
    const [mine, other] = [await createUser(), await createUser('LEAD')]
    await upload(other, 'sessions')
    // LEAD가 다른 멤버의 프로필에 올린 사진도 LEAD 자신의 프로필 사진으로 나오지 않는다.
    await upload(other, `users/${mine}`)

    expect(keys(await listed(actor(mine), 'sessions'))).toEqual([])
    expect(keys(await listed(actor(mine), 'users'))).toEqual([])
    expect(keys(await listed(actor(other, 'LEAD'), 'users'))).toEqual([])
  })

  it('leaves out images that a tool uploaded itself', async () => {
    const userId = await createUser()
    await upload(userId, 'sessions')
    await db.update(mcpImageUpload).set({ kind: 'presigned' })
    expect(keys(await listed(actor(userId), 'sessions'))).toEqual([])
  })

  it('leaves out uploads from before since', async () => {
    const userId = await createUser()
    await upload(userId, 'sessions')
    const later = new Date(Date.now() + 60_000).toISOString()
    expect(keys(await listed(actor(userId), 'sessions', later))).toEqual([])
  })

  it('counts files that never arrived or are not images', async () => {
    const userId = await createUser()
    const [arrived, missing, text] = await upload(userId, 'sessions', 3)
    r2.headImage.mockImplementation(async (key: string) => {
      if (key === missing)
        throw Object.assign(new Error(), { name: 'NotFound' })
      return { ContentLength: 100, ETag: '"e"' }
    })
    r2.readImageHead.mockImplementation(async (key: string) =>
      key === text ? new TextEncoder().encode('hello world') : PNG
    )

    const result = await listed(actor(userId), 'sessions')
    expect(keys(result)).toEqual([arrived])
    expect(result.unfinished).toBe(2)
  })

  it('leaves out uploads the cleanup has taken', async () => {
    const userId = await createUser()
    await upload(userId, 'sessions')
    await db.update(mcpImageUpload).set({ claimedAt: new Date() })
    expect(await listed(actor(userId), 'sessions')).toEqual({
      images: [],
      unfinished: 0,
      olderNotListed: false,
    })
  })

  it('returns the 100 newest and says when there are more', async () => {
    const userId = await createUser()
    await upload(userId, 'sessions')
    const newest = await upload(userId, 'sessions', 100)
    const result = await listed(actor(userId), 'sessions')
    expect(keys(result)).toEqual(newest)
    expect(result.olderNotListed).toBe(true)
  })
})

describe('image upload page', () => {
  const open = (target?: string) =>
    ImageUploadPage({
      params: Promise.resolve({}),
      searchParams: Promise.resolve(target === undefined ? {} : { target }),
    })
  const signIn = (id: string) =>
    getAuthSession.mockResolvedValue({
      user: { id, name: 'Uploader', email: 'u@example.com' },
      session: { id: 's' },
    })

  it('sends a signed-out visitor to sign in and back to the same page', async () => {
    getAuthSession.mockResolvedValue(null)
    await expect(open('sessions')).rejects.toThrow(
      'REDIRECT /auth/sign-in?image_upload=sessions'
    )
    expect(imageUploadReturnPath({ image_upload: 'sessions' })).toBe(
      '/auth/image-upload?target=sessions'
    )
    // 로그인 뒤 갈 곳은 이 화면뿐이다. 다른 주소를 실어 보낼 수 없다.
    expect(imageUploadReturnPath({ image_upload: '//evil.example' })).toBeNull()
    expect(imageUploadReturnPath({ image_upload: ['sessions'] })).toBeNull()
    expect(imageUploadReturnPath({})).toBeNull()
  })

  it('shows who is signed in and the upload button', async () => {
    signIn(await createUser())
    const html = renderToStaticMarkup(await open('sessions'))
    expect(html).toContain('Signed in as Uploader')
    expect(html).toContain('Choose images')
  })

  it.each([
    ['UNVERIFIED', 'sessions'],
    ['UNVERIFIED', 'users'],
    ['MEMBER', 'sessions'],
  ] as const)('refuses %s for %s', async (role, target) => {
    signIn(await createUser(role))
    const html = renderToStaticMarkup(await open(target))
    expect(html).toContain('This account cannot upload these images.')
    expect(html).not.toContain('Choose images')
  })

  it('asks a super admin for the second factor first', async () => {
    const id = await createUser('LEAD')
    await db.update(users).set({ isSuperAdmin: true })
    signIn(id)
    await expect(open('sessions')).rejects.toThrow(
      `REDIRECT /auth/second-factor?next=${encodeURIComponent('/auth/image-upload?target=sessions')}`
    )
  })

  it('refuses a link without a known target', async () => {
    const html = renderToStaticMarkup(await open('secrets'))
    expect(html).toContain('The link is not valid.')
  })
})
