// 메일과 무관한 요청에 SDK 비용을 더하지 않도록 Resend·환경변수는 발송 시에만 불러온다.
import 'server-only'

import type { ReactElement } from 'react'
import { PREVIEW_HOST } from '@/lib/deployment-targets'
import { logger } from '@/lib/server/logger'

/** 모든 메일의 발신자 표기. Resend에 인증된 도메인이어야 한다. */
export const EMAIL_SENDER = 'GDGoC Yonsei <gdgoc.yonsei@moveto.kr>'

export type EmailMessage = {
  to: string
  subject: string
  react: ReactElement
}

// Resend는 발송 실패를 던지지 않고 응답값으로 준다. 여기서 이유만 로그에 남긴다(수신 주소는 남기지 않는다).
// 하나가 던져도 나머지를 끝까지 기다린다. 응답 뒤에 도는 작업이라 먼저 끝나면 보내던 메일이 끊길 수 있다.
// 설정 예외는 호출부로 전달되며 수신자가 없으면 발송하지 않는다.
export async function sendEmails(
  messages: readonly EmailMessage[]
): Promise<void> {
  if (messages.length === 0) {
    return
  }

  const { getResendEnv, getSiteEnv } = await import('@/lib/server/env')
  // 시험 배포에는 키를 넣지 않지만, 운영의 비밀값 파일로 잘못 올려도 실제 회원에게 메일이 가지 않게 여기서도 막는다.
  if (new URL(getSiteEnv().NEXT_PUBLIC_SITE_URL).hostname === PREVIEW_HOST) {
    logger.info('email.send', 'Not sent: preview deployment', {
      count: messages.length,
    })
    return
  }

  const [{ Resend }, { renderMailHtml }] = await Promise.all([
    import('resend'),
    import('@/lib/server/mail-html'),
  ])
  const resend = new Resend(getResendEnv().RESEND_API_KEY)

  await Promise.all(
    messages.map(async ({ react, ...message }) => {
      try {
        const { error } = await resend.emails.send({
          from: EMAIL_SENDER,
          ...message,
          html: await renderMailHtml(react),
        })
        if (error) {
          logger.error('email.send', new Error(error.name), {
            statusCode: error.statusCode,
          })
        }
      } catch (error) {
        logger.error('email.send', error)
      }
    })
  )
}
