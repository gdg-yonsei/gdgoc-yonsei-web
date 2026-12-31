/**
 * 하루 한 번 D1 전체를 SQL 파일 하나로 만들어 비공개 버킷에 넣는다. 되살리는 방법은 docs/handoff.md의 "백업"에 있다.
 * Cloudflare의 내보내기 API를 쓰지 않는 까닭: 계정의 모든 D1을 여는 토큰이 필요하고, 100KB를 넘는 행은 다시 넣을 수 없다.
 */
import 'server-only'

import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { env } from 'cloudflare:workers'
import { logger } from '@/lib/server/logger'

const SEOUL_OFFSET_MS = 9 * 60 * 60 * 1000

/** D1의 문장 하나는 100,000바이트까지다. 표와 열의 이름이 들어갈 자리를 남긴다. */
const MAX_VALUES_BYTES = 90_000
/** 한 글자는 UTF-8로 최대 4바이트, 16진수로 적으면 그 두 배다. 한 조각은 80,000바이트를 넘지 않는다. */
const PIECE_CHARACTERS = 10_000
/** 방문 기록을 한 번에 읽는 행 수. Cron 한 번은 D1을 10,000번까지 읽을 수 있고, 방문 기록은 5GB(약 2천만 행)까지 쌓인다. */
const PAGE_ROWS = 4_000
/** 한 번에 올리는 크기. R2는 마지막 조각만 빼고 크기가 모두 같고 5MiB 이상이기를 요구한다. */
const PART_BYTES = 8 * 1024 * 1024

type Row = Record<string, string>
type Table = { name: string; sql: string; columns: string[]; parents: string[] }

const quoted = (name: string) => `"${name}"`

/** SQL에 적을 글. NUL이 있으면 SQLite가 문장을 거기서 끊으므로 바이트로 적는다. */
const literal = (text: string) =>
  text.includes('\0')
    ? `CAST(X'${Buffer.from(text).toString('hex')}' AS TEXT)`
    : `'${text.replaceAll("'", "''")}'`

/** 글은 't'를 붙여 그대로, 나머지는 SQLite가 적은 리터럴로 읽는다. JS의 수로 바꾸지 않아 값이 달라지지 않는다. */
const selectAll = ({ name, columns }: Table) =>
  `SELECT rowid AS "rowid", ${columns
    .map(quoted)
    .map(
      (column) =>
        `CASE typeof(${column}) WHEN 'text' THEN 't' || ${column} ELSE quote(${column}) END AS ${column}`
    )
    .join(', ')} FROM ${quoted(name)}`

/** 한 행을 넣는 문장. 너무 길면 가장 긴 글을 비워 넣고 뒤에 나눠 붙인다. */
function* rowStatements({ name, columns }: Table, row: Row) {
  const texts = columns.map((column) =>
    row[column]!.startsWith('t') ? row[column]!.slice(1) : null
  )
  const values = columns.map((column, i) =>
    texts[i] === null ? row[column]! : literal(texts[i]!)
  )
  const appends: string[] = []
  while (Buffer.byteLength(values.join(', ')) > MAX_VALUES_BYTES) {
    const longest = values.reduce(
      (best, value, i) => (value.length > values[best]!.length ? i : best),
      0
    )
    const characters = Array.from(texts[longest] ?? '')
    if (characters.length === 0) throw new Error(`${name} has a row too large`)
    values[longest] = "''"
    const column = quoted(columns[longest]!)
    for (let i = 0; i < characters.length; i += PIECE_CHARACTERS) {
      const piece = literal(characters.slice(i, i + PIECE_CHARACTERS).join(''))
      appends.push(
        `UPDATE ${quoted(name)} SET ${column} = ${column} || ${piece} WHERE rowid = last_insert_rowid()`
      )
    }
  }
  yield `INSERT INTO ${quoted(name)} (${columns.map(quoted).join(', ')}) VALUES (${values.join(', ')})`
  yield* appends
}

/** 외래 키가 가리키는 표가 먼저 온다. 되살릴 때 원격 D1은 외래 키를 문장마다 검사한다. */
function parentsFirst(tables: Table[]) {
  const ordered = new Set<Table>()
  const visited = new Set<Table>()
  const visit = (table: Table) => {
    if (visited.has(table)) return
    visited.add(table)
    tables.filter(({ name }) => table.parents.includes(name)).forEach(visit)
    ordered.add(table)
  }
  tables.forEach(visit)
  return [...ordered]
}

/**
 * 빈 D1에 차례로 실행하면 지금과 같은 DB가 되는 문장. 외래 키가 고유 인덱스를 가리키기도 하므로 행보다 인덱스를 먼저 만든다.
 * SQLite의 통계 표(`sqlite_stat*`)는 만들 수 없는 이름이라 뺀다.
 */
export async function* databaseStatements(database: D1Database) {
  const { results: schema } = await database
    .prepare(
      `SELECT type, name, sql,
         (SELECT json_group_array(name) FROM pragma_table_info(sqlite_master.name)) AS columns,
         (SELECT json_group_array("table") FROM pragma_foreign_key_list(sqlite_master.name)) AS parents
       FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_stat*'`
    )
    .all<Record<'type' | 'name' | 'sql' | 'columns' | 'parents', string>>()
  const tables = parentsFirst(
    schema
      .filter(({ type }) => type === 'table')
      .map(({ name, sql, columns, parents }) => ({
        name,
        sql,
        columns: JSON.parse(columns) as string[],
        parents: JSON.parse(parents) as string[],
      }))
  )
  // 방문 기록은 26개월 동안 쌓여 Worker의 메모리(128MB)를 넘을 수 있다. 서로만 가리키는 표라 따로 나눠 읽는다.
  const isLarge = ({ name }: Table) => name.startsWith('analytics_')
  const large = tables.filter(isLarge)
  const small = tables.filter((table) => !isLarge(table))

  // batch는 한 트랜잭션이라 같은 시점의 것이다. 방문 기록은 이때까지의 행만 넣는다. 저장된 차례도 그대로 옮긴다.
  const contents = await database.batch<Row>([
    ...small.map((table) =>
      database.prepare(`${selectAll(table)} ORDER BY rowid`)
    ),
    ...large.map(({ name }) =>
      database.prepare(`SELECT max(rowid) AS last FROM ${quoted(name)}`)
    ),
  ])
  // 자동 증가 ID를 어디까지 썼는지 적힌 표. SQLite가 스스로 만들고 행을 넣을 때마다 고치므로 마지막에 바꿔 넣는다.
  const isSequence = ({ name }: Table) => name === 'sqlite_sequence'
  const sqlOf = (wanted: (type: string) => boolean) =>
    schema.filter(({ type }) => wanted(type)).map(({ sql }) => sql)

  yield* tables.filter((table) => !isSequence(table)).map(({ sql }) => sql)
  yield* sqlOf((type) => type === 'index')
  for (const [i, table] of small.entries()) {
    if (isSequence(table)) continue
    for (const row of contents[i]!.results) yield* rowStatements(table, row)
  }
  for (const [i, table] of large.entries()) {
    const last = Number(contents[small.length + i]!.results[0]!.last)
    for (let after = 0; after < last;) {
      const { results } = await database
        .prepare(
          `${selectAll(table)} WHERE rowid > ? AND rowid <= ? ORDER BY rowid LIMIT ${PAGE_ROWS}`
        )
        .bind(after, last)
        .all<Row>()
      for (const row of results) yield* rowStatements(table, row)
      after = results.length < PAGE_ROWS ? last : Number(results.at(-1)!.rowid)
    }
  }
  yield 'DELETE FROM sqlite_sequence'
  for (const [i, table] of small.entries()) {
    if (!isSequence(table)) continue
    for (const row of contents[i]!.results) yield* rowStatements(table, row)
  }
  // 트리거는 넣는 행마다 돌지 않게 마지막에 만든다.
  yield* sqlOf((type) => type !== 'table' && type !== 'index')
}

/**
 * 압축한 파일을 나눠 올리고 크기를 돌려준다. 방문 기록이 쌓이면 압축해도 Worker의 메모리(128MB)를 넘는다.
 * workerd의 CompressionStream은 읽는 쪽을 기다리지 않고 끝까지 압축해 쌓아 두므로 node:zlib을 쓴다.
 */
async function uploadCompressed(
  upload: R2MultipartUpload,
  statements: AsyncIterable<string>
): Promise<number> {
  async function* lines() {
    for await (const statement of statements) yield `${statement};\n`
  }
  const parts: R2UploadedPart[] = []
  const part = new Uint8Array(PART_BYTES)
  let filled = 0
  const send = async () => {
    parts.push(
      await upload.uploadPart(parts.length + 1, part.subarray(0, filled))
    )
    filled = 0
  }
  await pipeline(
    Readable.from(lines()),
    createGzip(),
    async (compressed: AsyncIterable<Uint8Array>) => {
      for await (let bytes of compressed) {
        while (bytes.length > 0) {
          const fitting = bytes.subarray(0, PART_BYTES - filled)
          part.set(fitting, filled)
          filled += fitting.length
          bytes = bytes.subarray(fitting.length)
          if (filled === PART_BYTES) await send()
        }
      }
    }
  )
  if (filled > 0) await send()
  return (await upload.complete(parts)).size
}

/** 오늘(서울)의 백업을 저장한다. 오래된 것은 버킷의 만료 규칙이 지운다(docs/handoff.md의 "백업"). */
export async function backUpDatabase(now: Date): Promise<void> {
  const day = new Date(now.getTime() + SEOUL_OFFSET_MS)
    .toISOString()
    .slice(0, 10)
  const upload = await env.BACKUPS.createMultipartUpload(`${day}.sql.gz`)
  try {
    const bytes = await uploadCompressed(upload, databaseStatements(env.DB))
    logger.info('maintenance.backup', 'Saved the database', { bytes })
  } catch (error) {
    // 올리다 만 조각을 지운다. 파일은 complete가 끝나야 생기므로 같은 날의 앞선 백업은 그대로다.
    await upload.abort().catch(() => {})
    throw error
  }
}
