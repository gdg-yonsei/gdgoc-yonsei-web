// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { getTestDb, interleave } from '@/tests/helpers/d1-test-db'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

const getSession = async () => {
  const { GET } = await import('@/app/api/auth/[...all]/route')
  return GET(new Request('http://localhost:3000/api/auth/get-session'))
}

// Workers에서는 끝난 요청이 만든 약속이 영영 끝나지 않는다. 첫 요청의 준비를 함께 기다리면 그 isolate의 로그인이 모두 실패한다.
it('serves the next request when the one that started auth never finishes', async () => {
  await getTestDb()
  const never = vi.fn(() => new Promise(() => {}))
  interleave(/oauth_resource/i, never)

  void getSession()
  await vi.waitFor(() => expect(never).toHaveBeenCalled(), 30_000)

  expect((await getSession()).status).toBe(200)
}, 40_000)

it('keeps the instance that finished starting', async () => {
  const { getAuth } = await import('@/auth')
  expect(await getAuth()).toBe(await getAuth())
})
