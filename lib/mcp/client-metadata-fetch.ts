import 'server-only'

import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider'
import { assertPublicHost } from '@/lib/server/uploads/remote-fetch'

/**
 * CIMD 문서와 그 문서가 가리키는 키를 받는다. `@better-auth/cimd/node`의 함수는 `https.request`의 `lookup`으로
 * 연결할 IP를 고정하는데, Workers에는 이 옵션이 없어 모든 요청이 실패한다. 여기서는 IP를 고정하지 못한다. 검사한 뒤
 * DNS가 바뀌는 경우는 배포된 Worker의 fetch가 막는다(remote-fetch.ts 머리말). https인지는 라이브러리가 먼저 확인한다.
 */
export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (
  input,
  init
) => {
  const request = new Request(input, init)
  await assertPublicHost(new URL(request.url), request.signal)
  return fetch(request, { redirect: 'manual', cache: 'no-store' })
}
