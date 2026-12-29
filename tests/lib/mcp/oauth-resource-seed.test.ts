// @vitest-environment node
/**
 * 빈 DB에 처음 온 요청들이 `/api/mcp`의 oauth_resource 행을 만든다. Worker는 isolate마다 이 일을 하므로 여러 곳에서
 * 함께 시작해도 실패하거나 행이 두 개가 되면 안 된다. 그래서 배포 전에 행을 만들어 두는 단계가 없다.
 */
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/db', async () => ({ db: (await getTestDb()).db }))

import {
  emptyTables,
  getTestDb,
  interleave,
  queryLog,
  rows,
  takePendingInterleave,
} from '@/tests/helpers/d1-test-db'

const ORIGIN = 'http://localhost:3000'
const INSERT_RESOURCE = /insert into "oauth_resource"/

beforeEach(async () => {
  await getTestDb()
  await emptyTables()
  vi.resetModules()
  queryLog.length = 0
}, 60_000)

const register = async () => {
  const { POST } = await import('@/app/api/auth/[...all]/route')
  return POST(
    new Request(`${ORIGIN}/api/auth/oauth2/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({
        client_name: 'First',
        redirect_uris: ['https://client.example/callback'],
        token_endpoint_auth_method: 'none',
      }),
    })
  )
}
const resources = () => rows('select identifier from oauth_resource')
const ONE = [{ identifier: `${ORIGIN}/api/mcp` }]

it('creates the row once for requests that arrive together', async () => {
  const responses = await Promise.all(Array.from({ length: 10 }, register))
  expect(responses.map(({ status }) => status)).toEqual(Array(10).fill(201))
  expect(await resources()).toEqual(ONE)
}, 60_000)

it('goes on when another isolate creates the row between the look-up and the insert', async () => {
  interleave(INSERT_RESOURCE, () =>
    rows(
      `insert into oauth_resource (id, identifier, name) values ('other', ?, 'other') returning id`,
      `${ORIGIN}/api/mcp`
    )
  )
  expect((await register()).status).toBe(201)
  expect(takePendingInterleave()).toBe(false)
  expect(queryLog.some((query) => INSERT_RESOURCE.test(query))).toBe(true)
  expect(await resources()).toEqual(ONE)
}, 60_000)
