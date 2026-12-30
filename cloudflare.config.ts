/**
 * Worker의 바인딩·라우트·로그 설정. 빌드 모드가 대상을 정한다: `production`(운영), `preview`(가짜 데이터만 쓰는 시험 배포).
 * 비밀값은 이름만 선언한다.
 */
import { createWorkersResponseStoreSelfContainedConfig } from '@vinext/cloudflare/cache/config'
import {
  bindings,
  defineConfig,
  defineWorker,
  exports,
  triggers,
} from 'cf/config'
import { D1_DATABASE } from './db/d1-database.ts'
import {
  ALIAS_HOST,
  CANONICAL_HOST,
  EMAIL_SENDER,
  LOCAL_WORKER,
  deploymentTarget,
} from './lib/deployment-targets.ts'

const text = (name: string) => bindings.text(process.env[name] ?? '')

/** R2 주소에 들어간다. 비밀은 아니지만 비면 업로드가 모두 실패하므로 배포 빌드를 멈춘다. */
function accountId() {
  const id = process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  if (!/^[0-9a-f]{32}$/.test(id)) {
    throw new Error(
      'CLOUDFLARE_ACCOUNT_ID must be the 32-character account ID to build a deployment.'
    )
  }
  return bindings.text(id)
}

export default defineConfig(async ({ mode }) => {
  const target = deploymentTarget(mode)
  const isProduction = mode === 'production'
  const worker = target?.worker ?? LOCAL_WORKER
  const responseStore = await createWorkersResponseStoreSelfContainedConfig({
    worker,
    bucket: target?.responseBucket ?? 'gdgoc-yonsei-response-store',
  })

  return {
    worker: defineWorker({
      name: worker,
      entrypoint: './worker/index.ts',
      compatibilityDate: '2026-12-20',
      // 없으면 같은 존(moveto.kr)의 다른 호스트로 가는 fetch가 WAF·Access를 건너뛰고 원본 서버에 바로 닿는다. 사용자가
      // 준 이미지 주소를 받아 오므로(lib/server/uploads/remote-fetch.ts) 방문자와 같은 길로 보낸다.
      compatibilityFlags: ['global_fetch_strictly_public'],
      workersDev: false,
      assets: {
        htmlHandling: 'none',
        notFoundHandling: 'none',
        // 빌드 파일도 Worker를 거친다. 없는 파일의 응답을 고치기 위해서다(worker/index.ts).
        runWorkerFirst: ['/*', '!/*/_next/static/*'],
      },
      observability: { enabled: true },
      ...responseStore,
      // 매일 03:17(서울). 정리 작업(lib/server/maintenance.ts)이 방문이 적은 시각에 돈다.
      triggers: [
        ...(isProduction
          ? [ALIAS_HOST, CANONICAL_HOST].map((host) =>
              triggers.fetch({ pattern: `${host}/*`, zone: 'moveto.kr' })
            )
          : []),
        ...(target ? [triggers.scheduled({ schedule: '17 18 * * *' })] : []),
      ],
      ...(target && !isProduction
        ? { domains: [new URL(target.siteUrl).hostname] }
        : {}),
      exports: {
        ...responseStore.exports,
        RateLimiter: exports.durableObject({ storage: 'sqlite' }),
      },
      env: {
        ...responseStore.env,
        ASSETS: bindings.assets(),
        // 공유 카드의 사진 축소와 JPEG 인코딩(lib/seo/social-image.tsx).
        IMAGES: bindings.images(),
        DB: bindings.d1(target?.database ?? D1_DATABASE),
        // 매일 만드는 DB 백업(lib/server/backup.ts). 회원 정보가 들어 있으므로 공개 주소를 붙이지 않는다.
        BACKUPS: bindings.r2({
          name: target?.backupBucket ?? 'gdgoc-yonsei-db-backup',
        }),
        // 모든 isolate가 함께 세는 호출 제한(lib/server/rate-limit).
        RATE_LIMITER: bindings.durableObject({
          worker,
          exportName: 'RateLimiter',
        }),
        // Better Auth는 실행 중에 이 값을 찾는다. 없으면 개발 모드로 돌아 호출 제한이 꺼지고 오류 화면이 달라진다.
        NODE_ENV: bindings.text(
          target ? 'production' : (process.env.NODE_ENV ?? 'production')
        ),
        ...(target
          ? {
              BETTER_AUTH_URL: bindings.text(target.siteUrl),
              NEXT_PUBLIC_SITE_URL: bindings.text(target.siteUrl),
              NEXT_PUBLIC_IMAGE_URL: bindings.text(target.imageUrl),
              CLOUDFLARE_ACCOUNT_ID: accountId(),
              R2_BUCKET_NAME: bindings.text(target.imageBucket),
            }
          : {
              BETTER_AUTH_URL: text('BETTER_AUTH_URL'),
              NEXT_PUBLIC_SITE_URL: text('NEXT_PUBLIC_SITE_URL'),
              NEXT_PUBLIC_IMAGE_URL: text('NEXT_PUBLIC_IMAGE_URL'),
              CLOUDFLARE_ACCOUNT_ID: text('CLOUDFLARE_ACCOUNT_ID'),
              R2_BUCKET_NAME: text('R2_BUCKET_NAME'),
            }),
        // gdgoc.moveto.kr로 온 방문을 대표 주소로 보낸다(worker/index.ts). 학교 도메인이 이 Worker를 가리킬 때만 켠다.
        ALIAS_REDIRECT: bindings.text('on'),
        BETTER_AUTH_SECRET: bindings.secret(),
        GITHUB_CLIENT_ID: bindings.secret(),
        GITHUB_CLIENT_SECRET: bindings.secret(),
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        R2_ACCESS_KEY: bindings.secret(),
        R2_SECRET_KEY: bindings.secret(),
        // 시험 배포에는 두지 않는다. 실제 회원에게 메일이 나가는 일이 없다. 로컬에서는 보내지 않고 파일로 남긴다.
        ...(mode === 'preview'
          ? {}
          : {
              EMAIL: bindings.sendEmail({
                allowedSenderAddresses: [EMAIL_SENDER.email],
              }),
              // Search Console을 설정할 때 GSC_* 세 개를 bindings.secret()으로 여기에 더한다(docs/architecture/analytics.md).
              // 여기 적은 이름은 값이 없으면 배포가 거절되고, 빈 값은 앱의 환경 변수 검사에 걸린다.
            }),
      },
    }),
  }
})
