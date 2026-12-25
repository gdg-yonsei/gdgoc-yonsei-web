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

// 이 파일들은 앱을 거치지 않는다. 헤더는 public/_headers에서 온다.
test('build files are cached for good, and a missing one is not', async ({
  request,
}) => {
  const page = await request.get('/en')
  const [chunk] = /\/_next\/static\/[\w./~-]+\.js/.exec(await page.text())!
  const stored = await request.get(chunk)
  expect(stored.status()).toBe(200)
  expect(stored.headers()['cache-control']).toBe(
    'public, max-age=31536000, immutable'
  )

  const missing = await request.get('/_next/static/missing-chunk.js')
  expect(missing.status()).toBe(404)
  expect(missing.headers()['cache-control']).toBe('no-store')

  for (const name of [
    'content-security-policy',
    'permissions-policy',
    'referrer-policy',
    'strict-transport-security',
    'x-content-type-options',
    'x-frame-options',
  ]) {
    const expected = page.headers()[name]
    expect(expected, name).toBeTruthy()
    expect(stored.headers()[name], name).toBe(expected)
    expect(missing.headers()[name], name).toBe(expected)
  }
})
