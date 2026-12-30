// Cloudflare Email Service로 메일을 보낸다. 메일과 무관한 요청에 비용을 더하지 않도록 템플릿을 그리는 코드는 발송 시에만 불러온다.
import 'server-only'

import { env } from 'cloudflare:workers'
import type { ReactElement } from 'react'
import { EMAIL_SENDER } from '@/lib/deployment-targets'
import { logger } from '@/lib/server/logger'

export type EmailMessage = {
  to: string
  subject: string
  react: ReactElement
}

/** Cloudflare는 한꺼번에 몰리는 발송을 거절한다. 한도는 공개하지 않으므로 조금씩 보내고, 거절되면 쉬었다가 다시 보낸다. */
const BATCH_SIZE = 10
const RETRY_DELAYS_MS = [1_000, 3_000]
/** 응답 뒤의 작업은 30초가 지나면 로그도 없이 끊긴다. 그 전에 멈추고 남은 수를 남긴다. */
const TIME_LIMIT_MS = 20_000

const errorCode = (error: unknown) => (error as { code?: string } | null)?.code

async function send(
  mailer: NonNullable<typeof env.EMAIL>,
  { to, subject, react }: EmailMessage
) {
  const { renderMail } = await import('@/lib/server/mail-html')
  const body = await renderMail(react)
  for (const delay of [...RETRY_DELAYS_MS, null]) {
    try {
      await mailer.send({ from: EMAIL_SENDER, to, subject, ...body })
      return
    } catch (error) {
      if (delay === null || errorCode(error) !== 'E_RATE_LIMIT_EXCEEDED') {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

// 실패해도 던지지 않고 이유만 로그에 남긴다. 오류의 글에는 받는 주소가 있을 수 있어 코드만 남기거나 주소를 지운다.
// 하나가 실패해도 나머지를 끝까지 기다린다. 응답 뒤에 도는 작업이라 먼저 끝나면 보내던 메일이 끊길 수 있다.
export async function sendEmails(
  messages: readonly EmailMessage[]
): Promise<void> {
  // 시험 배포에는 바인딩이 없다(cloudflare.config.ts). 실제 회원에게 메일이 가지 않는다.
  const mailer = env.EMAIL
  if (!mailer) {
    logger.info('email.send', 'Not sent: this deployment cannot send mail', {
      count: messages.length,
    })
    return
  }

  const deadline = Date.now() + TIME_LIMIT_MS
  for (let i = 0; i < messages.length; i += BATCH_SIZE) {
    if (Date.now() > deadline) {
      logger.error('email.send', new Error('Ran out of time'), {
        unsent: messages.length - i,
      })
      return
    }
    await Promise.all(
      messages.slice(i, i + BATCH_SIZE).map(async (message) => {
        try {
          await send(mailer, message)
        } catch (error) {
          const reason =
            errorCode(error) ?? String(error).replaceAll(message.to, '[to]')
          logger.error('email.send', new Error(reason))
        }
      })
    )
  }
}
