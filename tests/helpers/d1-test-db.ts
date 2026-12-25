/** 테스트 파일마다 하나씩 띄우는 로컬 D1. 모든 마이그레이션이 적용돼 있다. */
import { afterAll } from 'vitest'
import { createDatabase } from '@/db/client'
import { openMemoryD1 } from '@/scripts/lib/local-d1'

/** 실행된 SQL 문. 테스트가 비우고 읽어 어떤 조회가 나갔는지 확인한다. */
export const queryLog: string[] = []

async function startDb() {
  const { d1, dispose } = await openMemoryD1()
  const db = createDatabase(d1, { logQuery: (query) => queryLog.push(query) })
  return { d1, db, dispose }
}

let shared: ReturnType<typeof startDb> | null = null

/** `vi.mock('@/db')`에서 `db`로 넘겨 서비스 코드를 그대로 실행한다. */
export function getTestDb() {
  shared ??= startDb()
  return shared
}

afterAll(async () => {
  await (await shared)?.dispose()
})
