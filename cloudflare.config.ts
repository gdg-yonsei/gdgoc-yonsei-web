/** Worker `gdgoc-yonsei-web`의 바인딩·라우트·로그 설정. 비밀값은 이름만 선언하고 값은 `wrangler secret put`으로 넣는다. */
import { createWorkersResponseStoreSelfContainedConfig } from '@vinext/cloudflare/cache/config'
import {
  bindings,
  defineConfig,
  defineWorker,
  exports,
  triggers,
} from 'cf/config'
import { D1_DATABASE } from './db/d1-database.ts'

const WORKER = 'gdgoc-yonsei-web'
const route = (pattern: string) =>
  triggers.fetch({ pattern, zone: 'moveto.kr' })

const responseStore = await createWorkersResponseStoreSelfContainedConfig({
  worker: WORKER,
  bucket: 'gdgoc-yonsei-response-store',
})

const text = (name: string, fallback: string) =>
  bindings.text(process.env[name] ?? fallback)

export default defineConfig({
  worker: defineWorker({
    name: WORKER,
    entrypoint: './worker/index.ts',
    compatibilityDate: '2026-12-20',
    // 없으면 같은 존(moveto.kr)의 다른 호스트로 가는 fetch가 WAF·Access를 건너뛰고 원본 서버에 바로 닿는다. 사용자가
    // 준 이미지 주소를 받아 오므로(lib/server/uploads/remote-fetch.ts) 방문자와 같은 길로 보낸다.
    compatibilityFlags: ['global_fetch_strictly_public'],
    workersDev: false,
    assets: {
      htmlHandling: 'none',
      notFoundHandling: 'none',
      runWorkerFirst: ['/*', '!/_next/static/*', '!/*/_next/static/*'],
    },
    observability: { enabled: true },
    ...responseStore,
    triggers: [
      route('gdgoc.moveto.kr/*'),
      route('gdgoc.yonsei.ac.kr/*'),
      // 매일 03:17(서울). 정리 작업(lib/server/maintenance.ts)이 방문이 적은 시각에 돈다.
      triggers.scheduled({ schedule: '17 18 * * *' }),
    ],
    exports: {
      ...responseStore.exports,
      RateLimiter: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      ...responseStore.env,
      ASSETS: bindings.assets(),
      // 공유 카드의 사진 축소와 JPEG 인코딩(lib/seo/social-image.tsx).
      IMAGES: bindings.images(),
      DB: bindings.d1(D1_DATABASE),
      // 모든 isolate가 함께 세는 호출 제한(lib/server/rate-limit).
      RATE_LIMITER: bindings.durableObject({
        worker: WORKER,
        exportName: 'RateLimiter',
      }),
      // Better Auth는 실행 중에 이 값을 찾는다. 없으면 개발 모드로 돌아 호출 제한이 꺼지고 오류 화면이 달라진다.
      NODE_ENV: text('NODE_ENV', 'production'),
      BETTER_AUTH_URL: text('BETTER_AUTH_URL', 'https://gdgoc.yonsei.ac.kr'),
      NEXT_PUBLIC_SITE_URL: text(
        'NEXT_PUBLIC_SITE_URL',
        'https://gdgoc.yonsei.ac.kr'
      ),
      NEXT_PUBLIC_IMAGE_URL: text(
        'NEXT_PUBLIC_IMAGE_URL',
        'https://image.gdgyonsei.moveto.kr'
      ),
      CLOUDFLARE_ACCOUNT_ID: text('CLOUDFLARE_ACCOUNT_ID', ''),
      R2_BUCKET_NAME: text('R2_BUCKET_NAME', 'gdgoc-yonsei'),
      BETTER_AUTH_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      R2_ACCESS_KEY: bindings.secret(),
      R2_SECRET_KEY: bindings.secret(),
      RESEND_API_KEY: bindings.secret(),
      GSC_CLIENT_EMAIL: bindings.secret(),
      GSC_PRIVATE_KEY: bindings.secret(),
      GSC_SITE_URL: bindings.secret(),
    },
  }),
})
