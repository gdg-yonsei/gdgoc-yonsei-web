// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { withForwardedClient } from '@/worker/cutover-proxy'

const SECRET = 'a-long-random-secret-that-only-the-old-server-knows'
const OLD_SERVER = '198.51.100.7'
const VISITOR = '203.0.113.9'

/** Cloudflare를 거쳐 Worker에 닿은 요청. X-Forwarded-For의 끝에는 언제나 Cloudflare에 접속한 주소가 있다. */
function arriving(headers: Record<string, string>, init: RequestInit = {}) {
  return new Request('https://gdgoc.yonsei.ac.kr/auth/sign-in', {
    ...init,
    headers: { 'cf-connecting-ip': OLD_SERVER, ...headers },
  })
}
const address = (request: Request) => request.headers.get('cf-connecting-ip')

describe('requests from the old server', () => {
  it.each([VISITOR, '2001:db8::1'])('uses the visitor address %s', (ip) => {
    const request = withForwardedClient(
      arriving({
        'x-cutover-proxy-secret': SECRET,
        'x-forwarded-for': `${ip}, ${OLD_SERVER}`,
      }),
      SECRET
    )
    expect(address(request)).toBe(ip)
  })

  it('cannot be fooled by an X-Forwarded-For that the visitor sent and Traefik kept', () => {
    const request = withForwardedClient(
      arriving({
        'x-cutover-proxy-secret': SECRET,
        'x-forwarded-for': `192.0.2.1, ${VISITOR}, ${OLD_SERVER}`,
      }),
      SECRET
    )
    expect(address(request)).toBe(VISITOR)
  })

  it.each([
    '',
    OLD_SERVER,
    `unknown, ${OLD_SERVER}`,
    `999.1.1.1, ${OLD_SERVER}`,
  ])('keeps the connecting address for the unusable value %j', (value) => {
    const request = withForwardedClient(
      arriving({ 'x-cutover-proxy-secret': SECRET, 'x-forwarded-for': value }),
      SECRET
    )
    expect(address(request)).toBe(OLD_SERVER)
  })

  it('keeps the method, body and other headers', async () => {
    const request = withForwardedClient(
      arriving(
        {
          'x-cutover-proxy-secret': SECRET,
          'x-forwarded-for': `${VISITOR}, ${OLD_SERVER}`,
          cookie: 'session=1',
        },
        { method: 'POST', body: 'payload' }
      ),
      SECRET
    )
    expect(request.method).toBe('POST')
    expect(request.headers.get('cookie')).toBe('session=1')
    expect(await request.text()).toBe('payload')
  })
})

describe('anyone else', () => {
  it.each([
    ['no secret is configured', undefined, SECRET],
    ['an empty secret is configured', '', ''],
    ['the secret is wrong', SECRET, 'wrong'],
    ['the secret is missing', SECRET, undefined],
  ])('cannot choose an address when %s', (_, configured, sent) => {
    const request = withForwardedClient(
      arriving({
        ...(sent === undefined ? {} : { 'x-cutover-proxy-secret': sent }),
        'x-forwarded-for': `${VISITOR}, ${OLD_SERVER}`,
      }),
      configured
    )
    expect(address(request)).toBe(OLD_SERVER)
    expect(request.headers.has('x-cutover-proxy-secret')).toBe(false)
    expect(request.headers.has('x-forwarded-for')).toBe(false)
  })
})

it('hands an ordinary request on untouched', () => {
  const request = arriving({})
  expect(withForwardedClient(request, SECRET)).toBe(request)
})
