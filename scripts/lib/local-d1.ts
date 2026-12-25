/**
 * Node에서 여는 로컬 D1. 테스트, 시드, 데이터 이전 검증이 함께 쓴다. 운영과 같은 workerd의 D1이라 매개변수 100개,
 * LIKE 50바이트 같은 제한과 batch의 원자성이 그대로 걸린다. 원격에는 연결하지 않는다.
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const MIGRATIONS_DIR = path.join(process.cwd(), 'drizzle')

/** 개발 서버(@cloudflare/vite-plugin)가 로컬 D1을 두는 곳. 시드와 e2e가 개발 서버와 같은 DB를 연다. */
const LOCAL_STATE_DIR = path.join(process.cwd(), '.cloudflare/state/v3')
/** `cloudflare.config.ts`의 D1 `id`. 로컬 파일 이름이 이 값으로 정해지므로 함께 바꾼다. */
const LOCAL_DATABASE_ID = '00000000-0000-0000-0000-000000000000'

/** `drizzle/*.sql`의 파일별 문장. 이름 순서다. 하위 폴더(postgres-archive)는 보지 않는다. */
export async function readMigrations() {
  const files = (await readdir(MIGRATIONS_DIR)).filter((file) =>
    file.endsWith('.sql')
  )
  return Promise.all(
    files.sort().map(async (name) => {
      const content = await readFile(path.join(MIGRATIONS_DIR, name), 'utf8')
      const statements = content
        .split('--> statement-breakpoint')
        .map((statement) => statement.trim())
        .filter(Boolean)
      return { name, statements }
    })
  )
}

async function openD1(database: string, persistTo?: string) {
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch: () => new Response(null) }',
      d1Databases: { DB: database },
      ...(persistTo ? { resourcePersistencePath: persistTo } : {}),
    })
  )
  const d1 = await miniflare.getD1Database('DB')
  return { d1, dispose: () => miniflare.dispose() }
}

/** 마이그레이션을 모두 적용한 빈 D1을 메모리에 띄운다. 다 쓰면 `dispose`로 workerd를 끈다. */
export async function openMemoryD1() {
  const opened = await openD1('memory')
  const migrations = await readMigrations()
  await opened.d1.batch(
    migrations.flatMap(({ statements }) =>
      statements.map((statement) => opened.d1.prepare(statement))
    )
  )
  return opened
}

/**
 * 개발 서버와 함께 쓰는 로컬 D1을 열고 아직 적용하지 않은 마이그레이션을 적용한다. 적용 기록은
 * `wrangler d1 migrations apply`와 같은 표에 남겨, 둘 중 무엇으로 적용해도 두 번 실행되지 않는다.
 */
export async function openLocalD1() {
  const opened = await openD1(LOCAL_DATABASE_ID, LOCAL_STATE_DIR)
  const { d1 } = opened
  await d1.exec(
    'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)'
  )
  const { results } = await d1
    .prepare('select name from d1_migrations')
    .all<{ name: string }>()
  const applied = new Set(results.map(({ name }) => name))
  for (const { name, statements } of await readMigrations()) {
    if (applied.has(name)) continue
    await d1.batch([
      ...statements.map((statement) => d1.prepare(statement)),
      d1.prepare('insert into d1_migrations (name) values (?)').bind(name),
    ])
  }
  return opened
}
