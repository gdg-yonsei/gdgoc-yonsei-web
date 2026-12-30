/**
 * Worker가 보낸 메일. 로컬 workerd는 메일을 보내지 않고 모아 두며, 미리보기 서버의 Local Explorer API로 읽을 수 있다.
 */
import { E2E_BASE_URL } from '../setup/worker-env'

const SENT_URL = `${E2E_BASE_URL}/cdn-cgi/local/explorer/api/local/email/sending`

type SentMail = { messageId: string; to: string[]; subject: string }
export type ReceivedMail = SentMail & {
  from: string
  html: string
  text: string
}

async function read<Result>(params: Record<string, string>) {
  const response = await fetch(`${SENT_URL}?${new URLSearchParams(params)}`)
  if (!response.ok) throw new Error(`${SENT_URL} said ${response.status}`)
  return (await response.json()) as {
    result: Result
    result_info?: { cursor?: string; has_more?: boolean }
  }
}

async function sentMails(): Promise<SentMail[]> {
  const mails: SentMail[] = []
  let cursor: string | undefined
  do {
    const page = await read<SentMail[]>(cursor ? { cursor } : {})
    mails.push(...page.result)
    cursor = page.result_info?.has_more ? page.result_info.cursor : undefined
  } while (cursor)
  return mails
}

/** 메일은 응답 뒤에 나가므로 올 때까지 기다린다. */
export async function receivedMail(
  to: string,
  subject?: string
): Promise<ReceivedMail> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const mail = (await sentMails()).find(
      (candidate) =>
        candidate.to.includes(to) && (!subject || candidate.subject === subject)
    )
    if (mail) {
      const { result } = await read<ReceivedMail>({ email_id: mail.messageId })
      return result
    }
    if (Date.now() > deadline) throw new Error(`No mail arrived for ${to}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}
