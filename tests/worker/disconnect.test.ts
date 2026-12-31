// @vitest-environment node
/**
 * 방문자가 연결을 끊었을 때 저장하던 요청이 끝까지 도는지 진짜 workerd에서 확인한다. Node 서버는 끝까지 실행하지만
 * Workers는 `finally`도 실행하지 않고 멈춘다.
 */
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { connect } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, beforeAll, expect, it } from 'vitest'

/** 저장한 뒤 정리하는 요청. 정리가 끝나기 전에 연결이 끊긴다. */
const APP = `
export default { async fetch(request, env) {
  const id = new URL(request.url).searchParams.get('id')
  await env.DONE.put(id + ' saved', '')
  await scheduler.wait(500)
  await env.DONE.put(id + ' cleaned up', '')
  return new Response('done')
} }`

let miniflare: Miniflare

beforeAll(async () => {
  const index = stripTypeScriptTypes(await readFile('worker/index.ts', 'utf8'))
    .replaceAll("'vinext/server/fetch-handler'", "'./app.js'")
    .replace("'@/lib/server/rate-limit/durable-object'", "'./stubs.js'")
    .replace("'@/lib/deployment-targets'", "'./stubs.js'")
    .replace("'./cutover-proxy'", "'./stubs.js'")
  const stubs = `
    export class RateLimiter {}
    export const ALIAS_HOST = 'alias.example', CANONICAL_HOST = 'site.example'
    export const withForwardedClient = (request) => request`
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: '2026-12-20',
      modules: [
        { type: 'ESModule', path: 'index.js', contents: index },
        { type: 'ESModule', path: 'app.js', contents: APP },
        { type: 'ESModule', path: 'stubs.js', contents: stubs },
      ],
      r2Buckets: { DONE: 'done' },
      // 보통의 주소는 앞의 중계 Worker가 받아 끊김을 가린다.
      unsafeDirectSockets: [{}],
    })
  )
  await miniflare.ready
}, 60_000)

afterAll(() => miniflare.dispose())

/** 요청을 보내고 저장이 끝나면 연결을 끊는다. 끊긴 뒤까지 끝난 일을 돌려준다. */
async function disconnectAfterSaving(method: string, path: string) {
  const bucket = await miniflare.getR2Bucket('DONE')
  const id = crypto.randomUUID()
  const done = async () =>
    (await bucket.list({ prefix: id })).objects.map(({ key }) =>
      key.slice(id.length + 1)
    )
  const { hostname, port } = await miniflare.unsafeGetDirectURL()
  const socket = connect(Number(port), hostname)
  socket.write(
    `${method} ${path}?id=${id} HTTP/1.1\r\nHost: site.example\r\nContent-Length: 0\r\n\r\n`
  )
  await expect.poll(done).toEqual(['saved'])
  socket.resetAndDestroy()
  await sleep(1_000)
  return done()
}

it.each([
  ['POST', '/admin/sessions'],
  // 처음 로그인하면 사용자와 계정을 따로 저장한다.
  ['GET', '/api/auth/callback/github'],
])('finishes %s %s after the visitor disconnects', async (method, path) => {
  expect(await disconnectAfterSaving(method, path)).toEqual([
    'cleaned up',
    'saved',
  ])
})

it('stops drawing a page that nobody waits for', async () => {
  expect(await disconnectAfterSaving('GET', '/ko')).toEqual(['saved'])
})
