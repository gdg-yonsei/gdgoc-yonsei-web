/**
 * `run`이 도는 동안 서버로 가는 요청을 모두 붙잡았다가 끝나면 보낸다. 이미 받아 둔 것만으로 화면이 바뀌는지 본다.
 * 링크가 미리 받는 것까지 끝난 뒤에 시작한다. Next 전용인 `instant()`(@next/playwright)를 대신한다. 빌드된 정적 파일(/_next/static)은 데이터가 아니므로 통과시킨다.
 */
import type { Page, Route } from '@playwright/test'

export async function withoutServer(page: Page, run: () => Promise<void>) {
  await page.waitForLoadState('networkidle')

  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  const isData = (url: URL) => !url.pathname.includes('/_next/static/')
  const hold = async (route: Route) => {
    await released
    await route.continue()
  }

  await page.route(isData, hold)
  try {
    await run()
  } finally {
    release()
    await page.unrouteAll({ behavior: 'wait' })
  }
}
