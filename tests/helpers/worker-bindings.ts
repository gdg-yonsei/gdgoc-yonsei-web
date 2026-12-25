/** Miniflare가 흉내 내는 Images 바인딩과 `public/`을 읽는 정적 자산 바인딩. `cloudflare:workers`의 env로 넘긴다. */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll } from 'vitest'

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

const ASSETS: WorkerBindings['ASSETS'] = {
  async fetch(url) {
    const file = decodeURIComponent(new URL(url).pathname)
    try {
      return new Response(
        new Uint8Array(await readFile(path.join('public', file))),
        { headers: { 'content-type': TYPES[path.extname(file)] ?? '' } }
      )
    } catch {
      return new Response(null, { status: 404 })
    }
  },
}

/** 파일의 테스트가 끝나면 workerd를 끈다. */
export async function openWorkerBindings() {
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch: () => new Response(null) }',
      images: { binding: 'IMAGES' },
    })
  )
  afterAll(() => miniflare.dispose())
  const IMAGES = (await miniflare.getImagesBinding(
    'IMAGES'
  )) as unknown as WorkerBindings['IMAGES']
  return { ASSETS, IMAGES }
}
