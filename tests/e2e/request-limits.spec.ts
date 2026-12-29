import { request as httpRequest } from 'node:http'
import { expect, test } from './helpers/test'
import { readSeededData } from './helpers/read-seeded-data'
import { ADMIN_STORAGE_STATE } from './setup/constants'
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

/** 헤더와 `chunks`를 보내고 응답 코드를 받는다. 길이를 적지 않으면 chunked로 간다. */
function post(
  headers: Record<string, string | number>,
  chunks: string[],
  end = true
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: 'localhost',
        port: E2E_PORT,
        path: '/auth/sign-in',
        method: 'POST',
        headers: { origin: E2E_BASE_URL, ...headers },
      },
      (response) => {
        response.resume()
        resolve(response.statusCode!)
        if (!end) request.destroy()
      }
    )
    request.on('error', reject)
    for (const chunk of chunks) request.write(chunk)
    if (end) request.end()
  })
}

/** content-length만 보는 검사는 이 요청을 막지 못한다. */
function postChunked(contentType: string, body: string): Promise<number> {
  const chunks: string[] = []
  for (let i = 0; i < body.length; i += 65_536) {
    chunks.push(body.slice(i, i + 65_536))
  }
  return post({ 'content-type': contentType }, chunks)
}

// 서버 액션 본문은 1MB까지다. Next에서는 proxyClientMaxBodySize와 함께 메모리 사용을 묶던 상한이다.
test.describe('server action body limit', () => {
  test('accepts a form below 1MB', async () => {
    const { contentType, body } = await signInForm(900_000)
    expect(await postChunked(contentType, body)).toBe(303)
  })

  test('refuses more than 1MB, with and without a declared length', async () => {
    // 상한(1,048,576바이트)을 조금 넘는 만큼만 보낸다. 많이 남기면 로컬 미리보기의 프록시가 500을 낸다(아래와 같다).
    const { contentType, body } = await signInForm(1_050_000)
    // 알린 길이만 보고 거절하므로 본문은 첫 글자만 보낸다. 남은 본문이 있으면 프록시가 보내다 끊겨 500을 낸다.
    const declared = await post(
      { 'content-type': contentType, 'content-length': body.length },
      [body.slice(0, 1)],
      false
    )
    expect(declared).toBe(413)
    expect(await postChunked(contentType, body)).toBe(413)
  })
})

// proxy는 /api 요청의 본문을 건드리지 않으므로 라우트마다 스스로 상한을 둔다.
test.describe('API body limits', () => {
  const oversized = (bytes: number) => JSON.stringify({ a: 'x'.repeat(bytes) })

  for (const [path, bytes, status] of [
    ['/api/auth/sign-in/social', 65_536, 413],
    // 수집은 언제나 204로 답하고 큰 본문을 버린다.
    ['/api/pulse', 16_384, 204],
  ] as const) {
    test(`${path} stops reading an oversized body`, async () => {
      // 상한을 조금 넘는 만큼만 보낸다. 본문을 다 받기 전에 답하면 로컬 미리보기의 프록시가 500을 낸다. 끝없는 본문을
      // 중간에 멈추는 것은 request-body.test.ts가 확인한다.
      const response = await fetch(E2E_BASE_URL + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: E2E_BASE_URL },
        body: oversized(bytes),
      })
      expect(response.status).toBe(status)
    })
  }

  // 로그인이 먼저인 라우트는 본문을 읽지 않고 거절한다.
  for (const [method, path, status] of [
    ['POST', '/api/mcp', 401],
    ['PUT', '/api/admin/members/someone', 403],
    ['POST', '/api/admin/projects/main-image', 403],
    ['POST', '/api/admin/projects/content-image', 403],
    ['POST', '/api/admin/sessions/main-image', 403],
    ['POST', '/api/admin/sessions/content-image', 403],
  ] as const) {
    test(`${path} refuses a stranger before the body`, async () => {
      const response = await fetch(E2E_BASE_URL + path, {
        method,
        headers: { 'content-type': 'application/json', origin: E2E_BASE_URL },
        body: oversized(65_536),
      })
      expect(response.status).toBe(status)
    })
  }
})

// 패딩만 다른 올바른 본문을 보낸다. 작은 본문은 통과하므로 큰 본문의 400은 크기 때문이다.
test.describe('admin API body limits when signed in', () => {
  test.use({ storageState: ADMIN_STORAGE_STATE })
  const image = { fileName: 'photo.png', type: 'image/png', size: 1000 }

  for (const [path, body] of [
    ['/api/admin/projects/main-image', async () => image],
    ['/api/admin/projects/content-image', async () => ({ images: [image] })],
    ['/api/admin/sessions/main-image', async () => image],
    ['/api/admin/sessions/content-image', async () => ({ images: [image] })],
    [
      '/api/admin/members/profile-image',
      async () => ({
        ...image,
        memberId: (await readSeededData()).adminUserId,
      }),
    ],
  ] as const) {
    test(`${path} refuses a body over 64KB`, async ({ request }) => {
      const send = async (padding: number) =>
        request.post(path, {
          data: { ...(await body()), padding: 'x'.repeat(padding) },
        })
      expect((await send(0)).status()).toBe(200)
      expect((await send(65_536)).status()).toBe(400)
    })
  }

  test('/api/admin/members/[memberId] refuses a body over 64KB', async ({
    request,
  }) => {
    const { adminUserId } = await readSeededData()
    const send = async (padding: number) => {
      const response = await request.put(
        `/api/admin/members/${adminUserId}`,
        // 이 주소는 저장할 수 없으므로 작은 본문도 거절되지만, 이유가 다르다.
        {
          data: {
            profileImage: 'https://example.com/a.png',
            padding: 'x'.repeat(padding),
          },
        }
      )
      return { status: response.status(), body: await response.json() }
    }
    const small = await send(0)
    const large = await send(65_536)
    expect(large.status).toBe(400)
    expect(large.body).not.toEqual(small.body)
  })
})
