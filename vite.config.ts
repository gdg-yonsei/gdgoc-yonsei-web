/** vinext로 Cloudflare Worker를 만드는 빌드 설정. Next 설정(헤더, 이미지, cacheLife)은 next.config.ts를 vinext가 읽는다. */
import { cloudflare } from '@cloudflare/vite-plugin'
import { responseStoreAdapter } from '@vinext/cloudflare/cache/response-store-adapter'
import vinext from 'vinext'
import { defineConfig, type Plugin } from 'vite'
import { applyTargetEnv } from './lib/deployment-targets'
import { localImages } from './scripts/vite/local-images'

/**
 * next/og(@vercel/og)는 글꼴에 없는 글자를 Google Fonts에서, 이모지를 jsDelivr에서 받아 온다. 제목의 글자를 외부로
 * 보내지 않고 외부 응답을 기다리지도 않도록 끈다. 라이브러리가 바뀌어 이 자리가 사라지면 빌드를 실패시킨다.
 */
function ogWithoutExternalAssets(): Plugin {
  const LOADER = 'var loadDynamicAsset = ({ emoji }) => {'
  return {
    name: 'og-without-external-assets',
    enforce: 'pre',
    transform: {
      filter: { id: /@vercel\/og\/dist\/index\.(edge|node)\.js/ },
      handler(code) {
        if (!code.includes(LOADER)) {
          this.error('@vercel/og의 외부 글꼴·이모지 로더를 찾지 못했습니다.')
        }
        return {
          code: code.replace(LOADER, () => `${LOADER} return async () => [];`),
          map: null,
        }
      },
    },
  }
}

export default defineConfig(({ mode }) => {
  applyTargetEnv(mode)
  return {
    plugins: [
      localImages(),
      ogWithoutExternalAssets(),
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
  }
})
