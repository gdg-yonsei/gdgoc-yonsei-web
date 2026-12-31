// @vitest-environment node
/**
 * CIMD 문서 받기를 진짜 workerd에서 확인한다. Node에서만 되는 옵션을 쓰면 Node에서 도는 테스트는 통과하고
 * 배포한 Worker에서만 실패한다.
 */
import { readFile } from 'node:fs/promises'
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const load = async (file: string) =>
  ts
    .transpile(await readFile(file, 'utf8'), {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
    })
    .replace("import 'server-only'", '')
    .replace("'@/lib/server/uploads/remote-fetch'", "'./remote-fetch.js'")

const WORKER = `
import { fetchClientMetadataResource } from './client-metadata-fetch.js'
export default { async fetch(request) {
  const { url, aborted } = await request.json()
  try {
    const response = await fetchClientMetadataResource(url, {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: aborted ? AbortSignal.abort() : AbortSignal.timeout(5000),
    })
    return Response.json({ status: response.status, body: await response.text() })
  } catch (error) {
    return Response.json({ error: error.message })
  }
} }`

/** 호스트 이름마다 DNS가 답할 IPv4 주소. */
const ADDRESSES: Record<string, string> = {
  'client.example': '93.184.216.34',
  'moved.example': '93.184.216.34',
  'internal.example': '10.0.0.5',
}

/** 문서를 받으러 나간 요청. DNS 질의는 넣지 않는다. */
const fetched: string[] = []

let miniflare: Miniflare

beforeAll(async () => {
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      compatibilityDate: '2026-12-20',
      compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
      modules: [
        { type: 'ESModule', path: 'main.js', contents: WORKER },
        {
          type: 'ESModule',
          path: 'client-metadata-fetch.js',
          contents: await load('lib/mcp/client-metadata-fetch.ts'),
        },
        {
          type: 'ESModule',
          path: 'remote-fetch.js',
          contents: await load('lib/server/uploads/remote-fetch.ts'),
        },
      ],
      outboundService: (request) => {
        const url = new URL(request.url)
        // Worker의 node:dns는 DNS over HTTPS로 묻는다.
        if (url.pathname === '/dns-query') {
          const name = url.searchParams.get('name') ?? ''
          const type = url.searchParams.get('type')
          const address = ADDRESSES[name]
          return Response.json({
            Status: 0,
            Question: [{ name, type: type === 'A' ? 1 : 28 }],
            Answer:
              address && type === 'A'
                ? [{ name, type: 1, TTL: 60, data: address }]
                : [],
          })
        }
        fetched.push(request.url)
        return url.hostname === 'moved.example'
          ? new Response(null, {
              status: 302,
              headers: { location: 'https://client.example/metadata.json' },
            })
          : Response.json({ accept: request.headers.get('accept') })
      },
    })
  )
  await miniflare.ready
}, 60_000)

afterAll(() => miniflare.dispose())

async function run(url: string, aborted = false) {
  fetched.length = 0
  const response = await miniflare.dispatchFetch('http://localhost/', {
    method: 'POST',
    body: JSON.stringify({ url, aborted }),
  })
  return response.json()
}

describe('fetchClientMetadataResource in workerd', () => {
  it('fetches a document from a public host', async () => {
    expect(await run('https://client.example/metadata.json')).toEqual({
      status: 200,
      body: '{"accept":"application/json"}',
    })
  })

  it('refuses a host that resolves to a private address', async () => {
    expect(await run('https://internal.example/metadata.json')).toEqual({
      error: 'The URL resolves to a non-public address.',
    })
    expect(fetched).toEqual([])
  })

  it('hands a redirect back without following it', async () => {
    expect(await run('https://moved.example/metadata.json')).toMatchObject({
      status: 302,
    })
    expect(fetched).toEqual(['https://moved.example/metadata.json'])
  })

  it('stops when the caller has already given up', async () => {
    expect(await run('https://client.example/metadata.json', true)).toEqual({
      error: expect.any(String),
    })
    expect(fetched).toEqual([])
  })
})
