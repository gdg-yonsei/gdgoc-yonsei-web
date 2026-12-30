// Next는 레이아웃과 페이지를 나란히 렌더링하므로 레이아웃의 redirect()·forbidden()은 페이지 본문을 막지 못한다.
// 관리자 페이지·메타데이터·데이터를 읽는 서버 컴포넌트는 DB를 읽기 전에 스스로 권한을 확인해야 한다.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '@/db/schema/users'

const mocks = vi.hoisted(() => ({
  getAuthSession: vi.fn(),
  getUserRole: vi.fn(),
  dbRead: vi.fn(),
}))

vi.mock('@/auth', () => ({ getAuthSession: mocks.getAuthSession }))
vi.mock('@/lib/server/fetcher/admin/get-user-role', () => ({
  getUserRole: mocks.getUserRole,
}))
// 거부하기 전에 2차 인증을 기다리는 최고관리자인지 저장된 역할을 한 번 본다. 이 조회는 화면의 데이터가 아니다.
vi.mock('@/lib/server/fetcher/admin/read-user-role', () => ({
  readUserRole: mocks.getUserRole,
}))
vi.mock('@/db', () => ({
  db: new Proxy(
    {},
    {
      get: (_, property) => {
        mocks.dbRead(property)
        throw new Error('DB_READ')
      },
    }
  ),
}))
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  forbidden: () => {
    throw new Error('FORBIDDEN')
  },
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: (href: string) => {
    throw new Error(`REDIRECT ${href}`)
  },
}))
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
  cookies: () => Promise.resolve({ get: () => undefined }),
}))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: () => Promise.resolve(),
}))

// 관리자 페이지 전체를 처음 불러오는 시간이 기본 제한(15초)을 넘을 수 있다.
vi.setConfig({ testTimeout: 60_000 })

type ServerFunction = (props: unknown) => unknown

const ADMIN_ROOT = resolve('app/(admin)/admin')
const UUID = '00000000-0000-4000-8000-000000000001'

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

const adminFiles = files(ADMIN_ROOT).map((path) => relative(ADMIN_ROOT, path))
// 병렬·가로채기 라우트의 page.tsx와 default.tsx도 함께 찾는다.
const pages = adminFiles.filter((path) =>
  /(^|\/)(page|default)\.tsx$/.test(path)
)
const dataComponents = adminFiles.filter((path) => {
  if (!/\.tsx$/.test(path) || /(^|\/)(page|default|layout)\.tsx$/.test(path)) {
    return false
  }
  const source = readFileSync(join(ADMIN_ROOT, path), 'utf8')
  return (
    !/^['"]use client['"]/m.test(source) &&
    /^import\s+(?!type\b|\{\s*type\s+\w+\s*\})[^'"]*?from\s+['"]@\/lib\/server\/(fetcher|services)\//m.test(
      source
    )
  )
})

function load(path: string) {
  return import(/* @vite-ignore */ join(ADMIN_ROOT, path)) as Promise<{
    default: ServerFunction
    generateMetadata?: ServerFunction
  }>
}

// 루트 레이아웃(로그인·UNVERIFIED 확인)을 뺀, 페이지를 감싸는 권한 레이아웃들.
function layoutsOf(page: string): string[] {
  const layouts: string[] = []
  for (let dir = dirname(page); dir !== '.'; dir = dirname(dir)) {
    const layout = join(dir, 'layout.tsx')
    if (adminFiles.includes(layout)) layouts.push(layout)
  }
  return layouts
}

function signIn(role: Role | null) {
  mocks.getAuthSession.mockResolvedValue(
    role ? { user: { id: 'me' }, session: { id: 'login-session' } } : null
  )
  mocks.getUserRole.mockResolvedValue(role ?? 'UNVERIFIED')
}

async function outcome(run: ServerFunction): Promise<string> {
  try {
    await run({
      children: null,
      params: Promise.resolve({
        generationId: '1',
        partId: '1',
        // 본인 id면 `own` 규칙까지 통과하므로, 레이아웃보다 느슨한 가드를 잡아낸다.
        memberId: 'me',
        projectId: UUID,
        sessionId: UUID,
      }),
      searchParams: Promise.resolve({ page: '/' }),
    })
    return 'RENDERED'
  } catch (error) {
    return (error as Error).message
  }
}

const DENIED = /^(FORBIDDEN|REDIRECT \/auth\/sign-in)$/

async function expectDeniedBeforeRead(run: ServerFunction) {
  signIn(null)
  expect(await outcome(run), 'anonymous').toMatch(DENIED)
  signIn('UNVERIFIED')
  expect(await outcome(run), 'UNVERIFIED').toBe('FORBIDDEN')
  expect(mocks.dbRead).not.toHaveBeenCalled()
}

describe('admin page guards', () => {
  beforeEach(() => vi.clearAllMocks())

  it('finds the pages and server components it checks', () => {
    expect(pages).toContain('page.tsx')
    expect(pages).toContain('members/accept/page.tsx')
    expect(dataComponents).toContain('members/members-table.tsx')
  })

  it.each(pages)(
    '%s denies anonymous and UNVERIFIED before any read',
    async (path) => {
      const { default: page, generateMetadata } = await load(path)

      await expectDeniedBeforeRead(page)
      if (generateMetadata) await expectDeniedBeforeRead(generateMetadata)
    }
  )

  it.each(dataComponents)(
    '%s denies anonymous and UNVERIFIED before any read',
    async (path) => {
      await expectDeniedBeforeRead((await load(path)).default)
    }
  )

  it.each(pages)(
    '%s allows exactly the roles its layouts allow',
    async (path) => {
      const { default: page, generateMetadata } = await load(path)
      const layouts = await Promise.all(layoutsOf(path).map(load))

      for (const role of ['LEAD', 'CORE', 'MEMBER', 'ALUMNUS'] as const) {
        signIn(role)
        const layoutOutcomes = await Promise.all(
          layouts.map((layout) => outcome(layout.default))
        )
        const denied = layoutOutcomes.includes('FORBIDDEN')
        mocks.dbRead.mockClear()

        for (const run of [page, generateMetadata]) {
          if (!run) continue
          const result = await outcome(run)
          if (denied) {
            expect(result, role).toBe('FORBIDDEN')
            expect(mocks.dbRead, role).not.toHaveBeenCalled()
          } else {
            expect(result, role).not.toMatch(DENIED)
          }
        }
      }
    }
  )
})
