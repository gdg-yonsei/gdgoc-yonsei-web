import { spawn } from 'node:child_process'
import { expect, test } from './helpers/test'
import { E2E_PORT } from './setup/worker-env'

/**
 * Workers에서는 요청이 끝나면 그 요청이 만든 약속이 영영 끝나지 않는다. 인증을 준비하던 요청이 먼저 끝나도 다음
 * 요청이 로그인할 수 있는지 본다. 아무 요청도 받지 않은 isolate가 필요해 이 테스트만 쓰는 Worker를 따로 띄운다.
 */
test('auth works after the request that started it has ended', async ({
  request,
}) => {
  const port = E2E_PORT + 500
  const origin = `http://localhost:${port.toString()}`
  const server = spawn(
    'node_modules/.bin/tsx',
    ['tests/e2e/setup/serve-worker.ts'],
    { stdio: 'ignore', env: { ...process.env, PORT: port.toString() } }
  )
  try {
    // 정적 파일은 Worker를 거치지 않는다.
    await expect(async () => {
      expect((await request.get(`${origin}/gdg-logo.svg`)).status()).toBe(200)
    }).toPass({ timeout: 30_000 })

    // 인증 모듈을 읽지만 준비를 기다리지 않고 끝나는 요청.
    expect((await request.get(`${origin}/api/mcp`)).status()).toBe(405)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await request.get(`${origin}/api/auth/get-session`)
      expect(response.status()).toBe(200)
    }
  } finally {
    const exited = new Promise((resolve) => server.once('exit', resolve))
    server.kill('SIGTERM')
    await exited
  }
})
