/**
 * 외부로 나가는 요청을 막고, 예상하지 못한 요청이 있으면 테스트를 실패시키는 `test`. 모든 스펙은 @playwright/test 대신
 * 이 파일을 쓴다. 막는 것은 Playwright 설정의 --host-resolver-rules이고, 여기서는 무엇이 막혔는지 확인한다.
 */
import { test as base, type BrowserContext } from '@playwright/test'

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

export const test = base.extend<{
  /** 이 테스트가 열려고 하는 외부 호스트. 요청은 그래도 막힌다. */
  expectedExternalHosts: string[]
  failOnExternalRequests: undefined
}>({
  expectedExternalHosts: [[], { option: true }],
  failOnExternalRequests: [
    async ({ context, expectedExternalHosts }, use) => {
      const hosts = externalHosts(context)
      await use(undefined)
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
