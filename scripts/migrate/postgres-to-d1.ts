/**
 * 운영 Postgres의 데이터를 D1으로 옮긴다. Postgres는 읽기 전용 트랜잭션 하나로만 읽고, 원격 D1에는 직접 연결하지 않는다.
 *
 *   umask 077
 *   POSTGRES_SOURCE_URL=… tsx scripts/migrate/postgres-to-d1.ts export <새 폴더>
 *   (D1에 마이그레이션을 적용한 뒤, 만들어진 파일을 이름 순서대로)
 *   wrangler d1 execute <DB> --remote --file <폴더>/01-user.sql
 *   wrangler d1 export <DB> --remote --output <폴더>/dump.sql
 *   POSTGRES_SOURCE_URL=… tsx scripts/migrate/postgres-to-d1.ts verify <폴더>/dump.sql [--final]
 *
 * 마지막 복사일 때만 `--final`을 붙인다. 다른 점이 없으면 `mark-complete.sql`이 생기고, 그것을 D1에 넣는 것이 맨 마지막
 * 단계다. 그때부터 앱이 이미지를 지우는 정리를 시작한다. 연습할 때는 붙이지 않는다.
 * 내보낸 뒤 원본이 바뀌면 verify가 다르다고 하므로, 두 명령 사이에는 앱의 쓰기를 멈춰 둔다.
 * SQL 파일과 덤프에는 회원 정보와 토큰이 들어 있다. 이 스크립트가 만드는 폴더는 이 사용자만 열 수 있지만, wrangler는 덤프를
 * 누구나 읽을 수 있게 만든다. 그래서 덤프도 이 폴더에 두고 umask를 바꾼다. 끝나면 폴더를 지운다. 화면에는 개수만 찍는다.
 */
import { mkdir, open, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import postgres from 'postgres'
import { D1_DATABASE } from '@/db/d1-database'
import {
  type Query,
  TIME_TYPES,
  completionMark,
  readTables,
  sequenceStatements,
  tableStatements,
  verify,
} from './transfer'

/** 폴더의 `숫자-표.sql`과 달리 숫자로 시작하지 않는다. 옮길 파일을 차례로 넣을 때 섞이지 않는다. */
const MARK_FILE = 'mark-complete.sql'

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

async function verifyDump(file: string, final: boolean) {
  const markFile = path.join(path.dirname(file), MARK_FILE)
  // 앞선 확인이 남긴 파일을 이번 결과로 착각하지 않게 먼저 지운다.
  await rm(markFile, { force: true })
  const target = new DatabaseSync(':memory:', {
    enableForeignKeyConstraints: false,
  })
  target.exec(await readFile(file, 'utf8'))
  const verification = await withSource((source) =>
    verify(source, (query) => Promise.resolve(target.prepare(query).all()))
  )
  const { tables, ties, problems, marked } = verification
  for (const { name, source, target, same } of tables) {
    console.log(`${same ? 'ok  ' : 'DIFF'} ${name}: ${source} -> ${target}`)
  }
  for (const { column, count } of ties) {
    console.log(`note ${column}: ${count} times became equal in milliseconds`)
  }
  if (marked) console.log('note D1 is already marked as the complete copy')
  for (const problem of problems) console.error(`FAIL ${problem}`)
  const mark = completionMark(verification, new Date())
  if (!mark) {
    process.exitCode = 1
  } else if (final) {
    await writeStatements(markFile, [mark].values())
    console.log(
      `The copy is complete. Last step:\n  wrangler d1 execute ${D1_DATABASE.name} --remote --file ${markFile}`
    )
  } else {
    console.log('This was a rehearsal: D1 is not marked as complete.')
  }
}

const {
  positionals: [command, target],
  values: { final },
} = parseArgs({
  allowPositionals: true,
  options: { final: { type: 'boolean', default: false } },
})
const run =
  target && command === 'export' && !final
    ? exportFiles(target)
    : target && command === 'verify'
      ? verifyDump(target, final)
      : undefined
if (!run) {
  console.error(
    [
      'Usage: umask 077, then',
      '  postgres-to-d1.ts export <new folder>',
      '  postgres-to-d1.ts verify <new folder>/dump.sql [--final]',
      'The files hold personal data: keep the D1 dump inside that folder.',
    ].join('\n')
  )
  process.exit(1)
}
run.catch((error: unknown) => {
  // Postgres 오류의 `detail`에는 값이 들어 있을 수 있어 메시지만 남긴다.
  console.error(error instanceof Error ? error.message : 'Unexpected error')
  process.exit(1)
})
