/** Worker `gdgoc-yonsei-web`의 바인딩·라우트·로그 설정. 비밀값은 이름만 선언하고 값은 `wrangler secret put`으로 넣는다. */
import { createWorkersResponseStoreSelfContainedConfig } from '@vinext/cloudflare/cache/config'
import { bindings, defineConfig, defineWorker, triggers } from 'cf/config'

const WORKER = 'gdgoc-yonsei-web'
const ROUTES = ['gdgoc.moveto.kr/*', 'gdgoc.yonsei.ac.kr/*']

const responseStore = await createWorkersResponseStoreSelfContainedConfig({
  worker: WORKER,
  bucket: 'gdgoc-yonsei-response-store',
})

const text = (name: string, fallback: string) =>
  bindings.text(process.env[name] ?? fallback)

export default defineConfig({
  worker: defineWorker({
    name: WORKER,
    entrypoint: 'vinext/server/fetch-handler',
    compatibilityDate: '2026-12-20',
    workersDev: false,
    assets: {
      htmlHandling: 'none',
      notFoundHandling: 'none',
      runWorkerFirst: ['/*', '!/_next/static/*', '!/*/_next/static/*'],
    },
    observability: { enabled: true },
    ...responseStore,
    triggers: ROUTES.map((pattern) =>
      triggers.fetch({ pattern, zone: 'moveto.kr' })
    ),
    exports: responseStore.exports,
    env: {
      ...responseStore.env,
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        name: 'gdgoc-yonsei-db',
        id: '00000000-0000-0000-0000-000000000000',
      }),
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
