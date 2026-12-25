import { request as httpRequest } from 'node:http'
import { expect, test } from './helpers/test'
import { E2E_BASE_URL, E2E_PORT } from './setup/worker-env'

/** 브라우저가 스크립트 없이 보내는 것과 같은 로그인 폼. `padding`만큼 본문을 키운다. */
async function signInForm(padding: number) {
  const html = await (await fetch(`${E2E_BASE_URL}/auth/sign-in`)).text()
  const form = /<form[\s\S]*?<\/form>/.exec(html)![0]
  const boundary = 'e2e-boundary'
  const part = (name: string, value: string) =>
    `--${boundary}\r\ncontent-disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
  const fields = [...form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)].map(
    ([input]) =>
      part(
        /name="([^"]*)"/.exec(input)![1]!,
        (/value="([^"]*)"/.exec(input)?.[1] ?? '')
          .replaceAll('&quot;', '"')
          .replaceAll('&amp;', '&')
      )
  )
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: `${fields.join('')}${part('padding', 'x'.repeat(padding))}--${boundary}--\r\n`,
  }
}

/** 길이를 알리지 않고(chunked) 보낸다. content-length만 보는 검사는 이 요청을 막지 못한다. */
function postChunked(contentType: string, body: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: 'localhost',
        port: E2E_PORT,
        path: '/auth/sign-in',
        method: 'POST',
        headers: { 'content-type': contentType, origin: E2E_BASE_URL },
      },
      (response) => {
        response.resume()
        resolve(response.statusCode!)
      }
    )
    request.on('error', reject)
    for (let i = 0; i < body.length; i += 65_536) {
      request.write(body.slice(i, i + 65_536))
    }
    request.end()
  })
}

// 서버 액션 본문은 1MB까지다. Next에서는 proxyClientMaxBodySize와 함께 메모리 사용을 묶던 상한이다.
test.describe('server action body limit', () => {
  test('accepts a form below 1MB', async () => {
    const { contentType, body } = await signInForm(900_000)
    expect(await postChunked(contentType, body)).toBe(303)
  })

  test('refuses more than 1MB, with and without a declared length', async () => {
    const { contentType, body } = await signInForm(1_200_000)
    const declared = await fetch(`${E2E_BASE_URL}/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': contentType, origin: E2E_BASE_URL },
      body,
    })
    expect(declared.status).toBe(413)
    expect(await postChunked(contentType, body)).toBe(413)
  })
})
