/**
 * 메일 템플릿을 Node의 온전한 React로 그려 출력한다. Worker가 보낸 HTML을 이것과 비교한다(mails.spec.ts).
 * Playwright는 가져온 TSX를 React가 아닌 자기 형식으로 바꾸므로 tsx로 따로 실행한다.
 */
import { createElement, type ComponentType } from 'react'
import { render } from 'react-email'

const [template = '', props = ''] = process.argv.slice(2)
const { default: Mail } = (await import(`../../../emails/${template}.tsx`)) as {
  default: ComponentType
}
process.stdout.write(await render(createElement(Mail, JSON.parse(props))))
