/**
 * 메일 템플릿을 HTML과, HTML을 보지 않는 곳에 쓸 글자로 바꾼다. 서버 컴포넌트 환경의 `react-dom/server`는 부르면 예외를 던지므로, 온전한 React가 있는 `ssr`
 * 환경의 모듈을 부른다. 빌드하면 같은 Worker 안의 다른 번들이 된다.
 */
import 'server-only'

import type { ReactElement } from 'react'

export async function renderMail(
  mail: ReactElement
): Promise<{ html: string; text: string }> {
  const { render, toPlainText } = await import.meta.viteRsc.import<
    typeof import('./mail-html.ssr')
  >('./mail-html.ssr', { environment: 'ssr' })
  const html = await render(mail)
  return { html, text: toPlainText(html) }
}
