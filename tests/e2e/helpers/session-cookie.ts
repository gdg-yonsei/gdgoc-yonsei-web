import { createHmac } from 'node:crypto'
import { E2E_AUTH_SECRET, E2E_BASE_URL } from '../setup/worker-env'

/** DB에 넣은 로그인 세션 토큰을 Better Auth가 받는 서명된 쿠키로 만든다. */
export function sessionCookie(token: string) {
  const signature = createHmac('sha256', E2E_AUTH_SECRET)
    .update(token)
    .digest('base64')
  const { protocol, hostname } = new URL(E2E_BASE_URL)
  const secure = protocol === 'https:'
  return {
    name: `${secure ? '__Secure-' : ''}better-auth.session_token`,
    value: `${token}.${signature}`,
    domain: hostname,
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'Lax' as const,
    expires: Math.floor(new Date('2099-01-01').getTime() / 1000),
  }
}
