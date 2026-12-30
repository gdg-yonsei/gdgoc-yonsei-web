import { env } from 'cloudflare:workers'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { error, render } = vi.hoisted(() => ({
  render: vi.fn(async () => ({ html: '<p>rendered</p>', text: 'rendered' })),
  error: vi.fn(),
}))

// 렌더링은 Worker의 다른 환경에서 돈다. 진짜 결과는 tests/e2e/mails.spec.ts가 확인한다.
vi.mock('@/lib/server/mail-html', () => ({ renderMail: render }))
vi.mock('@/lib/server/logger', () => ({ logger: { error, info: vi.fn() } }))

import { EMAIL_SENDER } from '@/lib/deployment-targets'
import { sendEmails } from '@/lib/server/email'

const send = vi.fn()
const message = {
  to: 'member@example.com',
  subject: 'Subject',
  react: createElement('p'),
}
/** Cloudflare의 오류. 메시지에 받는 주소가 들어 있을 수 있다. */
const refused = (code: string) =>
  Object.assign(new Error('member@example.com was refused'), { code })

describe('sendEmails', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    render.mockResolvedValue({ html: '<p>rendered</p>', text: 'rendered' })
    send.mockResolvedValue({ messageId: '1' })
    Object.assign(env, { EMAIL: { send } })
  })
  afterEach(() => vi.useRealTimers())

  // 실패는 화면에 보이지 않는다. 기록하지 않으면 메일이 끊겨도 아무도 모른다.
  it('logs a refused message without the recipient, and still sends the others', async () => {
    send.mockRejectedValueOnce(refused('E_RECIPIENT_SUPPRESSED'))

    await sendEmails([message, { ...message, to: 'other@example.com' }])

    expect(send.mock.calls).toEqual(
      ['member@example.com', 'other@example.com'].map((to) => [
        {
          from: EMAIL_SENDER,
          to,
          subject: 'Subject',
          html: '<p>rendered</p>',
          text: 'rendered',
        },
      ])
    )
    expect(error).toHaveBeenCalledExactlyOnceWith(
      'email.send',
      expect.objectContaining({ message: 'E_RECIPIENT_SUPPRESSED' })
    )
    expect(JSON.stringify(error.mock.calls)).not.toContain('example.com')
  })

  // 하나가 던졌다고 먼저 끝나면, 응답 뒤에 도는 작업이라 아직 보내던 메일이 끊길 수 있다.
  it('waits for the other messages when one cannot be drawn or sent', async () => {
    render.mockRejectedValueOnce(new Error('template'))
    let finish = () => {}
    send.mockRejectedValueOnce(new Error('network')).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ messageId: '1' })
      })
    )
    let done = false
    const sending = sendEmails([message, message, message]).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(send).toHaveBeenCalledTimes(2)
    expect(done).toBe(false)
    finish()
    await sending
    expect(error.mock.calls).toEqual([
      ['email.send', expect.objectContaining({ message: 'Error: template' })],
      ['email.send', expect.objectContaining({ message: 'Error: network' })],
    ])
  })

  it('tries again when Cloudflare says the messages come too fast', async () => {
    send
      .mockRejectedValueOnce(refused('E_RATE_LIMIT_EXCEEDED'))
      .mockRejectedValueOnce(refused('E_RATE_LIMIT_EXCEEDED'))
    const sending = sendEmails([message])
    await vi.advanceTimersByTimeAsync(10_000)
    await sending
    expect(send).toHaveBeenCalledTimes(3)
    expect(error).not.toHaveBeenCalled()
  })

  it('gives up after a few tries and logs it once', async () => {
    send.mockRejectedValue(refused('E_RATE_LIMIT_EXCEEDED'))
    const sending = sendEmails([message])
    await vi.advanceTimersByTimeAsync(30_000)
    await sending
    expect(send).toHaveBeenCalledTimes(3)
    expect(error).toHaveBeenCalledExactlyOnceWith(
      'email.send',
      expect.objectContaining({ message: 'E_RATE_LIMIT_EXCEEDED' })
    )
  })

  it('does not send every message of a large group at once', async () => {
    let open = 0
    let most = 0
    send.mockImplementation(async () => {
      most = Math.max(most, ++open)
      await new Promise((resolve) => setTimeout(resolve, 100))
      open -= 1
    })
    const sending = sendEmails(Array.from({ length: 60 }, () => message))
    await vi.advanceTimersByTimeAsync(10_000)
    await sending
    expect(send).toHaveBeenCalledTimes(60)
    expect(most).toBeLessThanOrEqual(10)
  })

  it('keeps the recipient out of the log when an error has no code', async () => {
    send.mockRejectedValueOnce(new TypeError('member@example.com is not valid'))
    await sendEmails([message])
    expect(error.mock.calls).toEqual([
      [
        'email.send',
        expect.objectContaining({ message: 'TypeError: [to] is not valid' }),
      ],
    ])
  })

  // 응답 뒤의 작업은 30초에 끊긴다. 끊기면 몇 명이 못 받았는지 아무 데도 남지 않는다.
  it('stops in time and logs how many were not sent', async () => {
    send.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      throw refused('E_RATE_LIMIT_EXCEEDED')
    })
    const start = Date.now()
    let finished = 0
    const sending = sendEmails(Array.from({ length: 60 }, () => message)).then(
      () => {
        finished = Date.now() - start
      }
    )
    await vi.advanceTimersByTimeAsync(60_000)
    await sending
    expect(finished).toBeLessThan(30_000)
    expect(error).toHaveBeenLastCalledWith(
      'email.send',
      expect.objectContaining({ message: 'Ran out of time' }),
      { unsent: 60 - send.mock.calls.length / 3 }
    )
  })

  it('sends nothing from a deployment without the mail binding', async () => {
    Object.assign(env, { EMAIL: undefined })
    await sendEmails([message])
    expect(render).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})
