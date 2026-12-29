import 'server-only'

/**
 * JSON을 받는 관리자·인증 요청의 본문 상한. 실제 본문은 수 KB다. Cloudflare는 100MB까지 넘겨주는데 isolate의 메모리는
 * 128MB이고 다른 요청과 함께 쓰므로, 큰 본문 하나를 읽다가 같은 isolate의 요청이 모두 끊길 수 있다.
 */
export const MAX_JSON_BODY_BYTES = 64 * 1024

/** 상한을 넘으면 나머지를 받지 않고 `null`이다. Content-Length가 없거나 틀린 요청도 있으므로 실제로 읽은 크기를 잰다. */
export async function readBodyWithin(
  request: Request,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null
  if (!request.body) return new Uint8Array()

  const body = new Uint8Array(maxBytes)
  let size = 0
  const reader = request.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return body.subarray(0, size)
    if (size + value.byteLength > maxBytes) {
      await reader.cancel()
      return null
    }
    body.set(value, size)
    size += value.byteLength
  }
}

/** JSON 본문. 너무 크거나 JSON이 아니면 `null`이고, 부른 곳의 검증이 400으로 답한다. */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    const body = await readBodyWithin(request, MAX_JSON_BODY_BYTES)
    return body && JSON.parse(new TextDecoder().decode(body))
  } catch {
    return null
  }
}
