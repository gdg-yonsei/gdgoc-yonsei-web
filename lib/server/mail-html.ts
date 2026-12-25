/**
 * 메일 템플릿을 HTML로 바꾼다. 서버 컴포넌트 환경의 `react-dom/server`는 부르면 예외를 던지므로, 온전한 React가 있는 `ssr`
 * 환경의 모듈을 부른다. 빌드하면 같은 Worker 안의 다른 번들이 된다.
 */
import 'server-only'

import type { ReactElement } from 'react'

export async function renderMailHtml(mail: ReactElement): Promise<string> {
  const { render } = await import.meta.viteRsc.import<
    typeof import('./mail-html.ssr')
  >('./mail-html.ssr', { environment: 'ssr' })
  return render(mail)
}
