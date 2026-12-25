// 앱이 쓰는 DB. Worker의 D1 바인딩 `DB`에 연결한다. Vitest는 `cloudflare:workers`를 tests/mocks의 대체물로 바꾸고,
// Node 스크립트는 이 파일 대신 `db/client.ts`의 `createDatabase`에 로컬 D1을 넘긴다.
import { env } from 'cloudflare:workers'
import { createDatabase } from '@/db/client'

export const db = createDatabase(env.DB)

export type { Database } from '@/db/client'
