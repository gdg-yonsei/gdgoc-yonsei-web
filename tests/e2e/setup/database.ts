/** e2e가 앱과 함께 쓰는 로컬 D1. 이 컴퓨터의 파일만 열 수 있으므로 운영 DB를 건드릴 수 없다. */
import { openLocalD1 } from '../../../scripts/lib/local-d1'

export async function openE2EDatabase() {
  const { d1, dispose } = await openLocalD1()
  return {
    d1,
    dispose,
    async rows<T = Record<string, unknown>>(sql: string, ...params: unknown[]) {
      const { results } = await d1
        .prepare(sql)
        .bind(...params)
        .all<T>()
      return results
    },
  }
}

// 이 컴퓨터에서 약 2.5초. 화면에 로딩 상태가 뜬 것을 확인할 만큼 길면 된다.
const SLOW_READ_STEPS = 30_000_000

/**
 * 표를 읽는 조회를 몇 초씩 걸리게 하고, 되돌리는 함수를 준다. D1에는 표 잠금이 없어, 같은 이름의 느린 뷰로
 * 잠시 바꿔 응답을 늦춘다. 그동안 이 표에 쓰면 오류가 난다.
 */
export async function slowReads(d1: D1Database, table: string) {
  await d1.batch([
    d1.prepare(`alter table "${table}" rename to "${table}_held"`),
    d1.prepare(`create view "${table}" as select * from "${table}_held" where (
      with recursive steps(n) as (select 1 union all select n + 1 from steps where n < ${SLOW_READ_STEPS})
      select count(*) from steps) > 0`),
  ])
  return () =>
    d1.batch([
      d1.prepare(`drop view "${table}"`),
      d1.prepare(`alter table "${table}_held" rename to "${table}"`),
    ])
}
