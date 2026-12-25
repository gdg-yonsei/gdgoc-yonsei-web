import { getAuth } from '@/auth'
import { toNextJsHandler } from 'better-auth/next-js'
import { MAX_JSON_BODY_BYTES, readBodyWithin } from '@/lib/server/request-body'

const handler = toNextJsHandler(async (request: Request) =>
  (await getAuth()).handler(request)
)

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

// 인증 요청 본문(등록 메타데이터, 토큰 교환, 패스키 응답)은 수 KB다. Better Auth는 본문 필드를
// 길이 제한 없이 verification·oauth_client 행에 저장하므로, 익명 요청이 큰 행을 쌓지 못하게 막는다.
export async function POST(request: Request) {
  if (!request.body) return handler.POST(request)
  const body = await readBodyWithin(request, MAX_JSON_BODY_BYTES)
  if (!body) return tooLarge()
  // Next가 넘기는 request는 Proxy라 `new Request(request, …)`로 복사할 수 없다.
  return handler.POST(
    new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body,
      signal: request.signal,
    })
  )
}
