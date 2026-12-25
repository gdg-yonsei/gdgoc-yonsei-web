/** vinext로 Cloudflare Worker를 만드는 빌드 설정. Next 설정(헤더, 이미지, cacheLife)은 next.config.ts를 vinext가 읽는다. */
import { cloudflare } from '@cloudflare/vite-plugin'
import { responseStoreAdapter } from '@vinext/cloudflare/cache/response-store-adapter'
import vinext from 'vinext'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    vinext({
      // 페이지 응답과 `use cache` 데이터를 Workers Response Store에 둔다(cloudflare.config.ts).
      // 메타데이터 Durable Object는 방문자가 있는 아시아·태평양에 처음 만든다.
      cache: responseStoreAdapter({
        mode: 'self-contained',
        locationHint: 'apac',
      }),
      // next.config.ts의 reactCompiler는 vinext가 읽지 않는다.
      react: { compiler: true },
    }),
    cloudflare({
      viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
    }),
  ],
})
