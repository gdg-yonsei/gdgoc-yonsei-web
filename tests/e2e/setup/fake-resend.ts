/**
 * Resend 대신 메일을 받는 로컬 서버. e2e Worker의 `RESEND_BASE_URL`이 여기를 가리키므로 실제 메일은 나가지 않는다.
 * serve-worker.ts가 Worker와 함께 띄우고, 테스트는 `receivedMail`로 받은 것을 읽는다.
 */
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { FAKE_RESEND_PORT, FAKE_RESEND_URL } from './worker-env'

export type ReceivedMail = {
  from: string
  to: string
  subject: string
  html: string
}

export function startFakeResend() {
  const mails: ReceivedMail[] = []
  return createServer((request, response) => {
    response.setHeader('content-type', 'application/json')
    if (request.method !== 'POST') {
      response.end(JSON.stringify(mails))
      return
    }
    void text(request).then((body) => {
      mails.push(JSON.parse(body) as ReceivedMail)
      response.end(JSON.stringify({ id: mails.length.toString() }))
    })
  }).listen(FAKE_RESEND_PORT, 'localhost')
}

/** 메일은 응답 뒤에 나가므로 올 때까지 기다린다. */
export async function receivedMail(
  to: string,
  subject?: string
): Promise<ReceivedMail> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const response = await fetch(`${FAKE_RESEND_URL}/emails`)
    const mails = (await response.json()) as ReceivedMail[]
    const mail = mails.find(
      (candidate) =>
        candidate.to === to && (!subject || candidate.subject === subject)
    )
    if (mail) return mail
    if (Date.now() > deadline) throw new Error(`No mail arrived for ${to}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}
