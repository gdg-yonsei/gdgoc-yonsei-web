import { auth } from '@/auth'
import { toNextJsHandler } from 'better-auth/next-js'

const handler = toNextJsHandler(auth)

// 인증 요청 본문(등록 메타데이터, 토큰 교환, 패스키 응답)은 수 KB다. Better Auth는 본문 필드를
// 길이 제한 없이 verification·oauth_client 행에 저장하므로, 익명 요청이 큰 행을 쌓지 못하게 막는다.
const MAX_BODY_BYTES = 64 * 1024

function tooLarge() {
  return Response.json(
    {
      error: 'invalid_request',
      error_description: 'request body is too large',
    },
    { status: 413 }
  )
}

export const GET = handler.GET

export async function POST(request: Request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    return tooLarge()
  }
  if (!request.body) return handler.POST(request)

  // Content-Length가 없거나 틀린 요청도 있으므로 실제로 읽은 크기로 다시 확인한다.
  const body = new Uint8Array(MAX_BODY_BYTES)
  let size = 0
  const reader = request.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.byteLength > MAX_BODY_BYTES) {
      await reader.cancel()
      return tooLarge()
    }
    body.set(value, size)
    size += value.byteLength
  }
  // Next가 넘기는 request는 Proxy라 `new Request(request, …)`로 복사할 수 없다.
  return handler.POST(
    new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: body.subarray(0, size),
      signal: request.signal,
    })
  )
}
