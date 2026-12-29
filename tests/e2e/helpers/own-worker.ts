import { spawn } from 'node:child_process'
import { expect } from '@playwright/test'

/**
 * 한 테스트만 쓰는 Worker를 빈 상태로 띄우고, 끝나면 멈춘다. 아무 요청도 받지 않은 isolate나 다른 설정값이 필요할 때 쓴다.
 * 준비를 확인하는 정적 파일은 Worker를 거치지 않는다.
 */
export async function withOwnWorker(
  port: number,
  overrides: Record<string, string>,
  run: (origin: string) => Promise<void>
) {
  const origin = `http://localhost:${port.toString()}`
  const server = spawn(
    'node_modules/.bin/tsx',
    ['tests/e2e/setup/serve-worker.ts'],
    {
      stdio: 'ignore',
      env: {
        ...process.env,
        PORT: port.toString(),
        E2E_WORKER_OVERRIDES: JSON.stringify(overrides),
      },
    }
  )
  try {
    await expect(async () => {
      expect((await fetch(`${origin}/gdg-logo.svg`)).status).toBe(200)
    }).toPass({ timeout: 30_000 })
    await run(origin)
  } finally {
    const exited = new Promise((resolve) => server.once('exit', resolve))
    server.kill('SIGTERM')
    await exited
  }
}
