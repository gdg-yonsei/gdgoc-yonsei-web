/**
 * 외부로 나가는 요청을 막고, 예상하지 못한 요청이 있으면 테스트를 실패시키는 `test`. 모든 스펙은 @playwright/test 대신
 * 이 파일을 쓴다. 막는 것은 Playwright 설정의 --host-resolver-rules이고, 여기서는 무엇이 막혔는지 확인한다.
 */
import { test as base, type BrowserContext, type Page } from '@playwright/test'

export * from '@playwright/test'

export function externalHosts(context: BrowserContext): Set<string> {
  const hosts = new Set<string>()
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol.startsWith('http') && url.hostname !== 'localhost') {
      hosts.add(url.hostname)
    }
  })
  return hosts
}

/**
 * 관리자 화면은 스크립트가 준비된 뒤에 `goto`가 끝나게 한다. Next는 준비된 뒤에야 화면을 보여 줬지만 Worker는 먼저 보여
 * 주므로, 뜨자마자 누른 클릭이 사라질 수 있다. 응답을 일부러 늦춘 검사(`waitUntil: 'commit'`)는 기다리지 않는다.
 */
function waitForAdminScripts(page: Page) {
  const goto = page.goto.bind(page)
  page.goto = async (url, options) => {
    const response = await goto(url, options)
    if (options?.waitUntil !== 'commit' && /\/admin(\/|$)/.test(page.url())) {
      await page.waitForLoadState('networkidle')
    }
    return response
  }
}

export const test = base.extend<{
  /** 이 테스트가 열려고 하는 외부 호스트. 요청은 그래도 막힌다. */
  expectedExternalHosts: string[]
  failOnExternalRequests: undefined
}>({
  expectedExternalHosts: [[], { option: true }],
  page: async ({ page }, provide) => {
    waitForAdminScripts(page)
    await provide(page)
  },
  failOnExternalRequests: [
    async ({ context, expectedExternalHosts }, provide) => {
      const hosts = externalHosts(context)
      await provide(undefined)
      base
        .expect(
          [...hosts].filter((host) => !expectedExternalHosts.includes(host)),
          '테스트가 localhost 밖으로 요청을 보냈습니다'
        )
        .toEqual([])
    },
    { auto: true },
  ],
})
