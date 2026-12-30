/**
 * Postgres의 행을 D1용 SQL로 바꾸고, 옮긴 뒤 두 DB가 같은지 비교한다. 연결과 파일은 postgres-to-d1.ts가 맡는다.
 * 옮길 표와 열은 D1 스키마(`db/schema`)에서 정하고, 바꾸는 방법은 Postgres의 열 형식에서 정한다.
 */
import { createHash } from 'node:crypto'
import { getTableColumns, is } from 'drizzle-orm'
import {
  SQLiteInteger,
  SQLiteTable,
  getTableConfig,
} from 'drizzle-orm/sqlite-core'
import { schema } from '@/db/client'
import { canonicalJson } from '@/lib/mcp/canonical-json'

/** timestamp, date의 형식 번호. Postgres 드라이버는 이 값을 Date로 바꾸지 않고 받은 글자 그대로 돌려줘야 한다. */
export const TIME_TYPES = [1114, 1082]

/**
 * 쿼리 하나를 실행해 행을 돌려주는 함수. Postgres와 SQLite를 같은 모양으로 다룬다. Postgres 쪽은 시각(`TIME_TYPES`)을
 * 글자로 준다.
 */
export type Query = (sql: string) => Promise<Record<string, unknown>[]>

type Column = { name: string; type: string; isNumber: boolean }
type Table = {
  name: string
  columns: Column[]
  primaryKey: string[]
  autoIncrement: boolean
}
type Row = (string | null)[]

const FETCH_ROWS = 1_000
/** D1의 문장 하나는 100 KB까지다. 구문이 들어갈 자리를 남긴다. */
const MAX_STATEMENT_BYTES = 90_000
/** UTF-8에서 한 글자는 최대 4바이트이므로 한 조각은 80 KB를 넘지 않는다. */
const PIECE_CHARACTERS = 20_000

const NUMBER_TYPES = ['timestamp', 'bool', 'int2', 'int4', 'int8', 'float8']
const TEXT_TYPES = [
  'text',
  'bpchar',
  'date',
  'uuid',
  'jsonb',
  '_text',
  'role',
  'userType',
  'sessionType',
  'activityCategory',
]

/**
 * 앱이 시각만으로 순서를 정하는 열. Postgres는 마이크로초, D1은 밀리초까지 저장하므로 원본에서 앞뒤가 있던 행이
 * 같은 시각이 될 수 있다. 유일 제약에 든 시각 열은 없다(테스트가 확인한다).
 */
const ORDERED_BY_TIME: Record<string, string[]> = {
  analytics_page_views: ['occurredAt'],
  announcements: ['createdAt'],
  mcp_action_request: ['createdAt'],
  mcp_audit_log: ['createdAt'],
  mcp_image_upload: ['expiresAt'],
  oauth_consent: ['updatedAt'],
  parts: ['createdAt'],
  projects: ['updatedAt'],
  sessions: ['startAt', 'endAt', 'createdAt'],
  user: ['createdAt', 'updatedAt'],
}

/**
 * 마지막 복사가 끝났다는 표시인 `maintenance_tasks` 행의 이름. 앱은 이 행이 있어야 운영 버킷의 이미지를 지운다
 * (lib/server/storage/removal-gate.ts). 확인되지 않은 복사본으로 지우면 옛 사이트가 쓰는 이미지가 없어진다.
 */
const COPY_MARK = 'postgres-copy'

/** 옮긴 뒤 D1에만 생긴 표와 열. Postgres에는 없으므로 복사하지도 비교하지도 않고, 새 행은 기본값을 갖는다. */
const ONLY_IN_D1 = [
  'totp_factor',
  'user.isSuperAdmin',
  'session.secondFactorAt',
  'authenticator.userVerifiedAt',
]

const quoted = (name: string) => `"${name}"`
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`

/** 부모 표가 먼저 오는 순서의 D1 표. 외래 키 검사가 켜진 채로 파일을 차례로 넣는다. */
function tablesParentsFirst() {
  const ordered = new Set<SQLiteTable>()
  const visit = (table: SQLiteTable) => {
    if (ordered.has(table)) return
    for (const key of getTableConfig(table).foreignKeys) {
      visit(key.reference().foreignTable)
    }
    ordered.add(table)
  }
  for (const value of Object.values(schema)) {
    if (is(value, SQLiteTable)) visit(value)
  }
  return [...ordered]
}

/** 원본의 표와 열이 D1 스키마와 정확히 같은지 보고, 열마다 원본 형식을 붙인다. */
export async function readTables(source: Query): Promise<Table[]> {
  const types = new Map<string, Map<string, string>>()
  for (const row of await source(
    `select c.table_name, c.column_name, c.udt_name from information_schema.columns c
     join information_schema.tables t using (table_schema, table_name)
     where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`
  )) {
    const columns =
      types.get(String(row.table_name)) ?? new Map<string, string>()
    types.set(String(row.table_name), columns)
    columns.set(String(row.column_name), String(row.udt_name))
  }

  const moved = tablesParentsFirst().filter(
    (table) => !ONLY_IN_D1.includes(getTableConfig(table).name)
  )
  const tables = moved.map((table): Table => {
    const config = getTableConfig(table)
    const source = types.get(config.name) ?? new Map<string, string>()
    types.delete(config.name)
    const movedColumns = config.columns.filter(
      ({ name }) => !ONLY_IN_D1.includes(`${config.name}.${name}`)
    )
    const columns = movedColumns.map(({ name }) => {
      const type = source.get(name)
      source.delete(name)
      if (!type) throw new Error(`Postgres has no ${config.name}.${name}`)
      const isNumber = NUMBER_TYPES.includes(type)
      if (!isNumber && !TEXT_TYPES.includes(type)) {
        throw new Error(`${config.name}.${name} has the unknown type ${type}`)
      }
      return { name, type, isNumber }
    })
    if (source.size > 0) {
      throw new Error(`D1 has no ${config.name}.${[...source.keys()].join()}`)
    }
    return {
      name: config.name,
      columns,
      primaryKey: [
        ...config.columns.filter((column) => column.primary),
        ...config.primaryKeys.flatMap((key) => key.columns),
      ].map((column) => column.name),
      autoIncrement: Object.values(getTableColumns(table)).some(
        (column) => is(column, SQLiteInteger) && column.autoIncrement
      ),
    }
  })
  if (types.size > 0) {
    throw new Error(`D1 has no table ${[...types.keys()].join()}`)
  }
  return tables
}

/** D1에 저장할 값을 Postgres가 글자로 만들게 하는 식. 시각은 밀리초로 버림한다(드라이버가 Date로 읽던 값과 같다). */
function sourceExpression({ name, type }: Column): string {
  const column = quoted(name)
  if (type === 'timestamp') {
    return `floor(extract(epoch from ${column}) * 1000)::bigint::text`
  }
  if (type === 'bool') return `${column}::int::text`
  if (type === 'date') return `to_char(${column}, 'YYYY-MM-DD')`
  if (type === '_text') return `to_json(${column})::text`
  return `${column}::text`
}

/** 결과를 나눠 읽는다. 한 번에 하나만 열 수 있다. */
async function* fetchRows(source: Query, select: string) {
  await source(`declare rows_to_move no scroll cursor for ${select}`)
  for (;;) {
    const rows = await source(`fetch ${FETCH_ROWS} from rows_to_move`)
    yield* rows
    if (rows.length < FETCH_ROWS) break
  }
  await source('close rows_to_move')
}

/**
 * 표의 행을 나눠 읽는다. 순서를 정하지 않아 Postgres가 저장한 차례를 따른다. 정렬 없이 읽던 조회가
 * D1에서도 같은 차례로 나온다.
 */
async function* readRows(source: Query, table: Table): AsyncGenerator<Row> {
  const expressions = table.columns.map(
    (column, index) => `${sourceExpression(column)} as c${index}`
  )
  for await (const row of fetchRows(
    source,
    `select ${expressions.join(', ')} from public.${quoted(table.name)}`
  )) {
    yield table.columns.map((column, i) => {
      const value = row[`c${i}`] as string | null
      if (
        table.name === 'maintenance_tasks' &&
        column.name === 'name' &&
        value === COPY_MARK
      ) {
        throw new Error(`maintenance_tasks already has a ${COPY_MARK} row`)
      }
      // 앱은 기다리는 요청을 저장된 글자로 찾는다. jsonb의 글자는 띄어쓰기와 키 순서가 앱이 쓴 것과 다르다.
      return table.name === 'mcp_action_request' && column.name === 'input'
        ? canonicalJson(JSON.parse(value!))
        : value
    })
  }
}

function toLiteral(column: Column, value: string | null): string {
  if (value === null) return 'null'
  if (!column.isNumber) return literal(value)
  if (!Number.isFinite(Number(value))) {
    throw new Error(`${column.name} holds a number that SQL cannot write`)
  }
  return value
}

/** 한 행의 `(값, …)`. 문장 제한보다 크면 가장 긴 글을 비워 두고, 뒤이어 조각을 붙일 UPDATE를 함께 돌려준다. */
function rowSql(table: Table, row: Row, maxBytes: number) {
  const values = [...row]
  const appends: string[] = []
  const tuple = () =>
    `(${table.columns.map((column, i) => toLiteral(column, values[i]!)).join(', ')})`
  const key = table.primaryKey
    .map((name) => {
      const index = table.columns.findIndex((column) => column.name === name)
      return `${quoted(name)} = ${toLiteral(table.columns[index]!, row[index]!)}`
    })
    .join(' and ')

  while (Buffer.byteLength(tuple()) > maxBytes) {
    const [longest] = table.columns
      .map((column, index) => ({ ...column, index }))
      .filter(({ isNumber, index }) => !isNumber && values[index])
      .sort((a, b) => values[b.index]!.length - values[a.index]!.length)
    if (!key || !longest) throw new Error(`${table.name} has a row too large`)
    const characters = Array.from(values[longest.index]!)
    values[longest.index] = ''
    for (let i = 0; i < characters.length; i += PIECE_CHARACTERS) {
      const piece = characters.slice(i, i + PIECE_CHARACTERS).join('')
      const column = quoted(longest.name)
      appends.push(
        `update ${quoted(table.name)} set ${column} = ${column} || ${literal(piece)} where ${key}`
      )
    }
  }
  return { tuple: tuple(), appends }
}

/** 표 하나를 넣는 문장. 마지막에 옮긴 행 수를 돌려준다. */
export async function* tableStatements(
  source: Query,
  table: Table
): AsyncGenerator<string, number> {
  const columns = table.columns.map(({ name }) => quoted(name)).join(', ')
  const insert = `insert into ${quoted(table.name)} (${columns}) values\n`
  let tuples: string[] = []
  let bytes = 0
  let count = 0
  // 이 행은 Worker가 첫 요청 때 스스로 만든다. 옮기기 전에 요청이 있었으면 identifier가 겹치므로 옮기는 행으로 바꾼다.
  if (table.name === 'oauth_resource') yield 'delete from oauth_resource'
  for await (const row of readRows(source, table)) {
    count += 1
    const { tuple, appends } = rowSql(
      table,
      row,
      MAX_STATEMENT_BYTES - insert.length
    )
    const size = Buffer.byteLength(tuple) + 2
    if (
      tuples.length > 0 &&
      insert.length + bytes + size > MAX_STATEMENT_BYTES
    ) {
      yield insert + tuples.join(',\n')
      tuples = []
      bytes = 0
    }
    tuples.push(tuple)
    bytes += size
    if (appends.length > 0) {
      yield insert + tuples.join(',\n')
      yield* appends
      tuples = []
      bytes = 0
    }
  }
  if (tuples.length > 0) yield insert + tuples.join(',\n')
  return count
}

/** Postgres가 지금까지 내준 가장 큰 자동 증가 ID. 지운 행의 ID까지 센다. */
async function lastIssuedId(source: Query, table: Table): Promise<number> {
  const [sequence] = await source(
    `select pg_get_serial_sequence('public.${quoted(table.name)}', 'id') as name`
  )
  const [state] = await source(
    `select last_value::text as last, is_called from ${String(sequence!.name)}`
  )
  return Number(state!.last) - (state!.is_called ? 0 : 1)
}

/** 새 행이 Postgres에서 받았을 다음 ID를 받게 한다. 지운 행의 ID를 다시 쓰지 않는다. */
export async function sequenceStatements(source: Query, tables: Table[]) {
  const statements: string[] = []
  for (const table of tables.filter(({ autoIncrement }) => autoIncrement)) {
    const last = await lastIssuedId(source, table)
    const name = literal(table.name)
    statements.push(
      `insert into sqlite_sequence (name, seq) select ${name}, 0 where not exists (select 1 from sqlite_sequence where name = ${name})`,
      `update sqlite_sequence set seq = max(seq, ${last}) where name = ${name}`
    )
  }
  return statements
}

/** 행의 차례와 상관없이 내용이 같으면 같은 값. 중복된 행도 개수까지 센다. */
function contentHash(rowHashes: string[]): string {
  return createHash('sha256').update(rowHashes.sort().join()).digest('hex')
}

const hashRow = (values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('base64')

/**
 * 드라이버가 준 값이 D1에 어떻게 있어야 하는지. 위의 `sourceExpression`이 틀려도 드러나도록, 변환하지 않고 읽은 값에서
 * 따로 계산한다. 그 식이나 `readRows`를 여기서 쓰지 않는다.
 */
function expectedValue(type: string, value: unknown): unknown {
  if (value === null) return null
  if (type === 'timestamp') {
    return new Date(`${(value as string).replace(' ', 'T')}Z`).getTime()
  }
  if (type === 'jsonb' || type === '_text') return canonicalJson(value)
  if (typeof value === 'boolean') return value ? 1 : 0
  return type === 'int8' ? Number(value) : value
}

/** D1의 값. JSON은 글자가 아니라 내용을 비교하도록 같은 모양으로 맞춘다. */
function storedValue(type: string, value: unknown): unknown {
  return (type === 'jsonb' || type === '_text') && typeof value === 'string'
    ? canonicalJson(JSON.parse(value))
    : value
}

export type Verification = {
  tables: { name: string; source: number; target: number; same: boolean }[]
  /** 옮긴 결과가 틀렸다는 뜻이다. 비어 있어야 한다. */
  problems: string[]
  /** 밀리초로 줄이며 같은 시각이 된 값의 수. 정렬에서 앞뒤가 바뀔 수 있을 뿐 데이터는 맞다. */
  ties: { column: string; count: number }[]
  /** D1에 복사가 끝났다는 표시가 이미 있다. 원본에는 없는 행이지만 차이로 세지 않는다. */
  marked: boolean
}

/** 복사가 끝났다고 표시하는 문장. 확인에서 문제가 하나라도 나왔으면 만들지 않는다. */
export function completionMark(
  { problems }: Verification,
  now: Date
): string | null {
  if (problems.length > 0) return null
  const at = now.getTime()
  return `insert into maintenance_tasks ("name", "updatedAt", "finishedAt") values (${literal(COPY_MARK)}, ${at}, ${at}) on conflict ("name") do nothing`
}

export async function verify(
  source: Query,
  target: Query
): Promise<Verification> {
  const result: Verification = {
    tables: [],
    problems: [],
    ties: [],
    marked: false,
  }
  const tables = await readTables(source)

  for (const table of tables) {
    const { name, columns } = table
    const sourceHashes: string[] = []
    for await (const row of readRows(source, table)) {
      sourceHashes.push(
        hashRow(
          row.map((value, i) =>
            value !== null && columns[i]!.isNumber ? Number(value) : value
          )
        )
      )
    }
    let targetRows = await target(
      `select ${columns.map((column) => quoted(column.name)).join(', ')} from ${quoted(name)}`
    )
    if (name === 'maintenance_tasks') {
      const moved = targetRows.filter((row) => row.name !== COPY_MARK)
      result.marked = moved.length < targetRows.length
      targetRows = moved
    }
    const sameText =
      contentHash(sourceHashes) ===
      contentHash(
        targetRows.map((row) =>
          hashRow(columns.map((column) => row[column.name]))
        )
      )

    const rawHashes: string[] = []
    for await (const row of fetchRows(
      source,
      `select * from public.${quoted(name)}`
    )) {
      rawHashes.push(
        hashRow(columns.map((c) => expectedValue(c.type, row[c.name])))
      )
    }
    const sameAsRaw =
      contentHash(rawHashes) ===
      contentHash(
        targetRows.map((row) =>
          hashRow(columns.map((c) => storedValue(c.type, row[c.name])))
        )
      )
    result.tables.push({
      name,
      source: sourceHashes.length,
      target: targetRows.length,
      same: sameText && sameAsRaw,
    })
    if (!sameText) result.problems.push(`${name}: rows differ`)
    if (!sameAsRaw) {
      result.problems.push(`${name}: rows differ from the raw rows`)
    }

    for (const { name: column } of columns.filter(
      ({ type }) => type === 'uuid'
    )) {
      const [row] = await target(
        `select count(*) as count from ${quoted(name)} where ${quoted(column)} <> lower(${quoted(column)})`
      )
      const count = Number(row!.count)
      if (count > 0) {
        result.problems.push(`${name}.${column}: ${count} not lower`)
      }
    }

    if (table.autoIncrement) {
      const [row] = await target(
        `select (select seq from sqlite_sequence where name = ${literal(name)}) as seq,
           (select coalesce(max(id), 0) from ${quoted(name)}) as last`
      )
      const last = Math.max(
        Number(row!.last),
        await lastIssuedId(source, table)
      )
      if (row!.seq === null || Number(row!.seq) < last) {
        result.problems.push(`${name}: the next id would repeat an old one`)
      }
    }

    for (const column of ORDERED_BY_TIME[name] ?? []) {
      const [row] = await source(
        `select (count(distinct ${quoted(column)}) - count(distinct date_trunc('milliseconds', ${quoted(column)})))::int as count from public.${quoted(name)}`
      )
      const count = Number(row!.count)
      if (count > 0) result.ties.push({ column: `${name}.${column}`, count })
    }
  }

  const orphans = await target('pragma foreign_key_check')
  if (orphans.length > 0) {
    result.problems.push(`${orphans.length} rows point at a missing row`)
  }
  return result
}
