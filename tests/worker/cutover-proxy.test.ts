// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { withForwardedClient } from '@/worker/cutover-proxy'

const SECRET = 'a-long-random-secret-that-only-the-old-server-knows'
const OLD_SERVER = '198.51.100.7'
const VISITOR = '203.0.113.9'

/** Cloudflare를 거쳐 Worker에 닿은 요청. X-Forwarded-For는 옛 서버가 보낸 그대로다(2026-12-25에 시험 배포에서 잰 모양). */
function arriving(headers: Record<string, string>, init: RequestInit = {}) {
  return new Request('https://gdgoc.yonsei.ac.kr/auth/sign-in', {
    ...init,
    headers: { 'cf-connecting-ip': OLD_SERVER, ...headers },
  })
}
const address = (request: Request) => request.headers.get('cf-connecting-ip')

describe('requests from the old server', () => {
  const from = (forwarded: string, connecting = OLD_SERVER) =>
    address(
      withForwardedClient(
        arriving({
          'cf-connecting-ip': connecting,
          'x-cutover-proxy-secret': SECRET,
          'x-forwarded-for': forwarded,
        }),
        SECRET
      )
    )

  it.each([VISITOR, '2001:db8::1'])('uses the visitor address %s', (ip) => {
    expect(from(ip)).toBe(ip)
  })

  // Cloudflare가 언젠가 접속한 주소를 덧붙이기 시작해도 방문자 모두가 옛 서버의 주소로 묶이지 않는다.
  it('finds the visitor when the address of the old server is appended', () => {
    expect(from(`${VISITOR}, ${OLD_SERVER}`)).toBe(VISITOR)
  })

  it.each(['', `, ${OLD_SERVER}`])(
    'cannot be fooled by an X-Forwarded-For that the visitor sent and Traefik kept (%j)',
    (appended) => {
      expect(from(`192.0.2.1, ${VISITOR}${appended}`)).toBe(VISITOR)
    }
  )

  it.each([
    ['2001:db8:0:0:0:0:0:7', '2001:db8::7'],
    ['2001:DB8::0007', '2001:db8::7'],
    ['::ffff:198.51.100.7', OLD_SERVER],
    [OLD_SERVER, '::ffff:c633:6407'],
  ])('knows the old server %s by its other spelling %s', (sent, connecting) => {
    expect(from(`${VISITOR}, ${sent}`, connecting)).toBe(VISITOR)
    expect(from(sent, connecting)).toBe(connecting)
  })

  it.each([
    '',
    OLD_SERVER,
    'unknown',
    `${VISITOR}, unknown`,
    '999.1.1.1',
    `unknown, ${OLD_SERVER}`,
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
          'x-forwarded-for': VISITOR,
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
        'x-forwarded-for': VISITOR,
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
