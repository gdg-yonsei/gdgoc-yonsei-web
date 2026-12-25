/** D1(SQLite) 스키마가 함께 쓰는 컬럼 모양. SQLite에는 시각·enum·uuid·배열 타입이 없어 여기서 한 번만 정한다. */
import { sql, type SQL } from 'drizzle-orm'
import {
  check,
  customType,
  integer,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core'

/** 시각. DB에는 밀리초 정수, TS에서는 Date다. 이름을 빼면 필드 이름을 컬럼 이름으로 쓴다. */
export const timestamp = (name: string) =>
  integer(name, { mode: 'timestamp_ms' })

/** `timestamp`의 DB 기본값. unixepoch의 소수는 밀리초까지만 정확하므로 반올림해 정수로 만든다. */
export const NOW = sql`(cast(round(unixepoch('subsec') * 1000) as integer))`

/**
 * uuid. SQLite는 대소문자가 다른 uuid를 다른 값으로 보므로 넣을 때와 비교할 때 모두 소문자로 맞춘다.
 * 대문자가 섞인 주소로 열어도 같은 행을 찾는다.
 */
export const uuid = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) => value.toLowerCase(),
})

/**
 * Better Auth가 쓰는 배열·json 컬럼. SQLite 어댑터는 값을 JSON 문자열로 바꿔 넘기고 앱 코드는 값 그대로
 * 넘기므로, 문자열은 이미 JSON으로 본다. 그러지 않으면 어댑터가 쓴 값이 두 번 감싸진다.
 */
export const authJson = customType<{ data: unknown; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) =>
    typeof value === 'string' ? value : JSON.stringify(value),
  fromDriver: (value) => JSON.parse(value) as unknown,
})

/** enum 컬럼에 정해진 값만 들어가게 하는 CHECK. 이름은 테이블과 컬럼으로 만든다. */
export function enumCheck(
  name: string,
  column: AnySQLiteColumn,
  values: readonly string[]
) {
  const list: SQL = sql.raw(values.map((value) => `'${value}'`).join(', '))
  return check(name, sql`${column} in (${list})`)
}
