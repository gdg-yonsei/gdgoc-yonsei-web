/**
 * 운영 Postgres의 데이터를 D1으로 옮긴다. Postgres는 읽기 전용 트랜잭션 하나로만 읽고, 원격 D1에는 직접 연결하지 않는다.
 *
 *   umask 077
 *   POSTGRES_SOURCE_URL=… tsx scripts/migrate/postgres-to-d1.ts export <새 폴더>
 *   (D1에 마이그레이션을 적용한 뒤, 만들어진 파일을 이름 순서대로)
 *   wrangler d1 execute <DB> --remote --file <폴더>/01-user.sql
 *   wrangler d1 export <DB> --remote --output <폴더>/dump.sql
 *   POSTGRES_SOURCE_URL=… tsx scripts/migrate/postgres-to-d1.ts verify <폴더>/dump.sql
 *
 * 내보낸 뒤 원본이 바뀌면 verify가 다르다고 하므로, 두 명령 사이에는 앱의 쓰기를 멈춰 둔다.
 * SQL 파일과 덤프에는 회원 정보와 토큰이 들어 있다. 이 스크립트가 만드는 폴더는 이 사용자만 열 수 있지만, wrangler는 덤프를
 * 누구나 읽을 수 있게 만든다. 그래서 덤프도 이 폴더에 두고 umask를 바꾼다. 끝나면 폴더를 지운다. 화면에는 개수만 찍는다.
 */
import { mkdir, open, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import postgres from 'postgres'
import {
  type Query,
  TIME_TYPES,
  readTables,
  sequenceStatements,
  tableStatements,
  verify,
} from './transfer'

async function withSource<T>(run: (source: Query) => Promise<T>) {
  const url = process.env.POSTGRES_SOURCE_URL
  if (!url) throw new Error('POSTGRES_SOURCE_URL is not set')
  const client = postgres(url, {
    max: 1,
    onnotice: () => {},
    // 드라이버는 시간대 없는 시각을 이 컴퓨터의 시간대로 읽는다. 바꾸지 않고 글자로 받는다.
    types: {
      time: {
        to: 25,
        from: TIME_TYPES,
        serialize: String,
        parse: (text: string) => text,
      },
    },
  })
  try {
    // 표마다 따로 읽어도 모두 같은 시점의 데이터가 되도록 한 스냅숏에서 읽는다.
    return await client.begin(
      'isolation level repeatable read read only',
      (transaction) => run((query) => transaction.unsafe(query))
    )
  } finally {
    await client.end()
  }
}

/** 문장을 파일 하나에 쓰고, 생성기가 돌려준 값을 준다. 개인정보가 들어가므로 이 사용자만 읽게 한다. */
async function writeStatements<T>(
  file: string,
  statements: AsyncIterator<string, T> | Iterator<string, T>
): Promise<T> {
  const handle = await open(file, 'wx', 0o600)
  try {
    for (;;) {
      const next = await statements.next()
      if (next.done) return next.value
      await handle.write(`${next.value};\n`)
    }
  } finally {
    await handle.close()
  }
}

async function exportFiles(folder: string) {
  // 이전 실행의 파일이 섞이지 않게 새 폴더만 받는다.
  await mkdir(folder, { mode: 0o700 })
  await withSource(async (source) => {
    const tables = await readTables(source)
    const fileOf = (index: number, name: string) =>
      path.join(folder, `${String(index + 1).padStart(2, '0')}-${name}.sql`)
    for (const [index, table] of tables.entries()) {
      const file = fileOf(index, table.name)
      const count = await writeStatements(file, tableStatements(source, table))
      // 문장이 없는 파일은 wrangler가 오류로 본다.
      if (count === 0) await rm(file)
      console.log(`${table.name}: ${count}`)
    }
    const sequences = await sequenceStatements(source, tables)
    await writeStatements(
      fileOf(tables.length, 'sequences'),
      sequences.values()
    )
  })
}

async function verifyDump(file: string) {
  const target = new DatabaseSync(':memory:', {
    enableForeignKeyConstraints: false,
  })
  target.exec(await readFile(file, 'utf8'))
  const { tables, ties, problems } = await withSource((source) =>
    verify(source, (query) => Promise.resolve(target.prepare(query).all()))
  )
  for (const { name, source, target, same } of tables) {
    console.log(`${same ? 'ok  ' : 'DIFF'} ${name}: ${source} -> ${target}`)
  }
  for (const { column, count } of ties) {
    console.log(`note ${column}: ${count} times became equal in milliseconds`)
  }
  for (const problem of problems) console.error(`FAIL ${problem}`)
  if (problems.length > 0) process.exitCode = 1
}

const [command, target] = process.argv.slice(2)
const run =
  command === 'export'
    ? exportFiles
    : command === 'verify'
      ? verifyDump
      : undefined
if (!run || !target) {
  console.error(
    [
      'Usage: umask 077, then',
      '  postgres-to-d1.ts export <new folder>',
      '  postgres-to-d1.ts verify <new folder>/dump.sql',
      'The files hold personal data: keep the D1 dump inside that folder.',
    ].join('\n')
  )
  process.exit(1)
}
run(target).catch((error: unknown) => {
  // Postgres 오류의 `detail`에는 값이 들어 있을 수 있어 메시지만 남긴다.
  console.error(error instanceof Error ? error.message : 'Unexpected error')
  process.exit(1)
})
