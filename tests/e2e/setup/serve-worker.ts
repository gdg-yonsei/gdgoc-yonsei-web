/**
 * 빌드한 Worker를 로컬 workerd에서 띄운다. 포트마다 상태 폴더가 달라 D1·R2·캐시가 섞이지 않으므로 샤드 여러 개를 함께
 * 돌릴 수 있다. 상태는 매번 빈 채로 시작하고, D1은 global-setup.ts가 채운다.
 */
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { startFakeResend } from './fake-resend'
import { E2E_PORT, E2E_STATE_DIR, E2E_WORKER_ENV } from './worker-env'
import { WORKER_LOG } from './worker-log'

await rm(E2E_STATE_DIR, { recursive: true, force: true })
await mkdir(E2E_STATE_DIR, { recursive: true })
startFakeResend()

const server = spawn(
  process.execPath,
  [
    'node_modules/vite/bin/vite.js',
    'preview',
    '--config',
    'tests/e2e/setup/preview.config.ts',
    '--host',
    'localhost',
    '--port',
    E2E_PORT.toString(),
    '--strictPort',
    // Vite는 프로젝트당 미리보기 하나만 허용한다. 샤드는 포트와 상태 폴더가 달라 서로 부딪치지 않는다.
    '--bypass-lock',
  ],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ...E2E_WORKER_ENV,
      // 따로 띄운 Worker만 다른 값을 쓴다(helpers/own-worker.ts).
      ...(JSON.parse(process.env.E2E_WORKER_OVERRIDES ?? '{}') as object),
    },
  }
)
// 화면에 그대로 보이면서 worker-log.ts가 끝에 읽을 파일에도 남긴다.
const log = createWriteStream(WORKER_LOG)
server.stdout.pipe(process.stdout)
server.stderr.pipe(process.stderr)
server.stdout.pipe(log, { end: false })
server.stderr.pipe(log, { end: false })
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.kill(signal))
}
server.on('exit', (code) => process.exit(code ?? 0))
