// e2e가 쓸 Worker를 가짜 설정값으로 한 번 빌드한다. 샤드들은 이 결과를 함께 쓴다(serve-worker.ts).
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { E2E_WORKER_ENV } from './worker-env'

const { status } = spawnSync('pnpm', ['build', '--mode', 'e2e'], {
  stdio: 'inherit',
  env: { ...process.env, ...E2E_WORKER_ENV },
})
if (status !== 0) process.exit(status ?? 1)

// 주소는 샤드마다 다르다. 비밀값처럼 두면 미리보기가 띄울 때 환경 변수에서 읽는다.
const CONFIG = '.cloudflare/output/v1/workers/default/worker.config.json'
const config = JSON.parse(readFileSync(CONFIG, 'utf8')) as {
  env: Record<string, { type: string; [option: string]: unknown }>
}
config.env.BETTER_AUTH_URL = { type: 'secret' }
config.env.NEXT_PUBLIC_SITE_URL = { type: 'secret' }
config.env.NEXT_PUBLIC_IMAGE_URL = { type: 'secret' }
config.env.RESEND_BASE_URL = { type: 'secret' }
// 이미지 버킷도 로컬 R2로 만들고 S3 주소를 연다. 앱은 바인딩이 아니라 S3 요청으로 쓴다.
config.env.R2_LOCAL_ENDPOINT = { type: 'secret' }
const dev = {
  experimentalS3Credentials: {
    accessKeyId: E2E_WORKER_ENV.R2_ACCESS_KEY,
    secretAccessKey: E2E_WORKER_ENV.R2_SECRET_KEY,
  },
}
config.env.E2E_IMAGE_BUCKET = {
  type: 'r2',
  name: E2E_WORKER_ENV.R2_BUCKET_NAME,
  dev,
}
// 매일 만드는 DB 백업을 테스트가 읽는다.
config.env.BACKUPS = { ...config.env.BACKUPS!, dev }
writeFileSync(CONFIG, JSON.stringify(config))
