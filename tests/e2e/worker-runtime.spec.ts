import { expect, test } from './helpers/test'

// Better Auth는 실행 중에 NODE_ENV를 찾아 개발 모드인지 정한다. 개발 모드의 오류 화면은 200 HTML이다.
test('the built Worker runs its dependencies in production mode', async ({
  request,
}) => {
  const response = await request.get('/api/auth/error?error=probe', {
    maxRedirects: 0,
  })
  expect(response.status()).toBe(302)
  expect(response.headers().location).toContain('error=probe')
})

test('a host other than the real address stays out of search results', async ({
  request,
}) => {
  for (const path of ['/en', '/robots.txt', '/en/project/no-such-generation']) {
    const { 'x-robots-tag': robots } = (await request.get(path)).headers()
    expect(robots, path).toContain('noindex')
  }
})
