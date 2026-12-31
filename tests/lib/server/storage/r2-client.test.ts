// @vitest-environment node
/**
 * R2 클라이언트로 큰 본문을 보내는 데 걸리는 시간을 진짜 workerd에서 확인한다. Node에서는 R2가 `100-continue`로 바로
 * 답해 드러나지 않는다.
 */
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import { type Rolldown, build } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const ENTRY = 'virtual:entry'
const WORKER = `
import { PutObjectCommand } from '@aws-sdk/client-s3'
import { r2Client } from '@/lib/server/storage/r2-client'
export default { async fetch(request) {
  const Body = new Uint8Array(await request.arrayBuffer())
  await r2Client.send(new PutObjectCommand({ Bucket: 'bucket', Key: 'key', Body }))
  return new Response('stored')
} }`

const path = (relative: string) =>
  fileURLToPath(new URL(`../../../../${relative}`, import.meta.url))

/** R2가 받은 본문의 크기. */
const received: number[] = []

let miniflare: Miniflare

beforeAll(async () => {
  const output = (await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'entry',
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : undefined),
        load: (id) => (id === `\0${ENTRY}` ? WORKER : undefined),
      },
    ],
    resolve: {
      alias: {
        'server-only': path('tests/mocks/server-only.ts'),
        '@': path('.'),
      },
    },
    ssr: { noExternal: true },
    build: {
      ssr: true,
      write: false,
      minify: false,
      rolldownOptions: {
        input: ENTRY,
        external: [/^node:/, ...builtinModules],
        output: { format: 'esm', codeSplitting: false },
      },
    },
  })) as Rolldown.RolldownOutput
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: '2026-12-20',
      modules: [
        {
          type: 'ESModule',
          path: 'main.js',
          contents: output.output[0].code,
        },
      ],
      bindings: {
        CLOUDFLARE_ACCOUNT_ID: 'account',
        R2_ACCESS_KEY: 'key',
        R2_SECRET_KEY: 'secret',
      },
      outboundService: async (request) => {
        received.push((await request.arrayBuffer()).byteLength)
        return new Response(null, { headers: { etag: '"etag"' } })
      },
    })
  )
  await miniflare.ready
}, 60_000)

afterAll(() => miniflare?.dispose())

it('sends a body over 2MB without waiting for 100-continue', async () => {
  const size = 3 * 1024 * 1024
  const startedAt = performance.now()
  const response = await miniflare.dispatchFetch('http://localhost/', {
    method: 'POST',
    body: new Uint8Array(size),
  })

  expect(await response.text()).toBe('stored')
  expect(received).toEqual([size])
  // SDK는 `continue`를 6초 기다린다.
  expect(performance.now() - startedAt).toBeLessThan(4_000)
})
