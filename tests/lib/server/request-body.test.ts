// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  MAX_JSON_BODY_BYTES,
  readBodyWithin,
  readJsonBody,
} from '@/lib/server/request-body'

const post = (body: BodyInit, headers: HeadersInit = {}) =>
  new Request('https://gdgoc.yonsei.ac.kr/api/x', {
    method: 'POST',
    body,
    headers,
    // Node는 스트림 본문에 이 값을 요구한다.
    duplex: 'half',
  } as RequestInit)

describe('readBodyWithin', () => {
  it('returns the whole body up to the limit', async () => {
    expect(await readBodyWithin(post('12345'), 5)).toEqual(
      new TextEncoder().encode('12345')
    )
    expect(await readBodyWithin(post('123456'), 5)).toBeNull()
  })

  it('stops reading a stream that never says how long it is', async () => {
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1024
        controller.enqueue(new Uint8Array(1024))
      },
    })
    expect(await readBodyWithin(post(endless), 4096)).toBeNull()
    expect(sent).toBeLessThan(10 * 1024)
  })
})

describe('readJsonBody', () => {
  it('parses JSON and turns anything else into null', async () => {
    expect(await readJsonBody(post('{"a":1}'))).toEqual({ a: 1 })
    expect(await readJsonBody(post('{'))).toBeNull()
    const large = JSON.stringify({ a: 'x'.repeat(MAX_JSON_BODY_BYTES) })
    expect(await readJsonBody(post(large))).toBeNull()
  })
})
