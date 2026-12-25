import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { send, error, site } = vi.hoisted(() => ({
  send: vi.fn(),
  error: vi.fn(),
  site: { url: 'https://gdgoc.yonsei.ac.kr' },
}))

vi.mock('resend', () => ({
  Resend: class {
    emails = { send }
  },
}))
vi.mock('@/lib/server/env', () => ({
  getResendEnv: () => ({ RESEND_API_KEY: 'test' }),
  getSiteEnv: () => ({ NEXT_PUBLIC_SITE_URL: site.url }),
}))
// 렌더링은 Worker의 다른 환경에서 돈다. 진짜 결과는 tests/e2e/mails.spec.ts가 확인한다.
vi.mock('@/lib/server/mail-html', () => ({
  renderMailHtml: async () => '<p>rendered</p>',
}))
vi.mock('@/lib/server/logger', () => ({ logger: { error, info: vi.fn() } }))

import { EMAIL_SENDER, sendEmails } from '@/lib/server/email'

const message = {
  to: 'member@example.com',
  subject: 'Subject',
  react: createElement('p'),
}

describe('sendEmails', () => {
  beforeEach(() => vi.clearAllMocks())

  // Resend는 실패를 던지지 않고 돌려준다. 보지 않으면 메일이 끊겨도 아무도 모른다.
  it('logs a refused message without the recipient, and still sends the others', async () => {
    send
      .mockResolvedValueOnce({
        data: null,
        error: {
          name: 'rate_limit_exceeded',
          message: 'member@example.com was refused',
          statusCode: 429,
        },
      })
      .mockResolvedValueOnce({ data: { id: '1' }, error: null })

    await sendEmails([message, { ...message, to: 'other@example.com' }])

    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledWith({
      from: EMAIL_SENDER,
      to: 'member@example.com',
      subject: 'Subject',
      html: '<p>rendered</p>',
    })
    expect(error).toHaveBeenCalledExactlyOnceWith(
      'email.send',
      expect.objectContaining({ message: 'rate_limit_exceeded' }),
      { statusCode: 429 }
    )
    expect(JSON.stringify(error.mock.calls)).not.toContain('example.com')
  })

  it('sends nothing from the preview deployment, even with a working key', async () => {
    site.url = 'https://gdgoc-preview.moveto.kr'
    try {
      await sendEmails([message])
    } finally {
      site.url = 'https://gdgoc.yonsei.ac.kr'
    }
    expect(send).not.toHaveBeenCalled()
  })
})
