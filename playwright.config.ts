import { defineConfig, devices } from '@playwright/test'
import { E2E_BASE_URL, E2E_PORT } from './tests/e2e/setup/worker-env'

// 빌드한 Worker를 로컬 workerd에서 검사한다. 샤드마다 PORT를 다르게 주면 DB와 결과 폴더도 나뉜다.
const port = E2E_PORT.toString()

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: `./test-results/${port}`,
  globalSetup: './tests/e2e/setup/global-setup.ts',
  globalTeardown: './tests/e2e/setup/worker-log.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [
    [process.env.CI ? 'github' : 'list'],
    ['html', { open: 'never', outputFolder: `playwright-report/${port}` }],
  ],
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    launchOptions: {
      // 외부 사이트(GitHub·Google 로그인, 이미지 서버)에 실제로 닿지 않게 한다. helpers/test.ts가 막힌 요청을 확인한다.
      args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'],
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec tsx tests/e2e/setup/serve-worker.ts',
    // DB를 읽지 않는 경로로 준비를 확인한다. 빈 DB로 그린 페이지가 캐시에 남지 않게 하기 위해서다.
    url: `${E2E_BASE_URL}/robots.txt`,
    reuseExistingServer: false,
    timeout: 120 * 1000,
  },
})
