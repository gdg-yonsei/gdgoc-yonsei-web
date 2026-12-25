/**
 * Node에서 여는 로컬 D1. 테스트, 시드, 데이터 이전 검증이 함께 쓴다. 운영과 같은 workerd의 D1이라 매개변수 100개,
 * LIKE 50바이트 같은 제한과 batch의 원자성이 그대로 걸린다. 원격에는 연결하지 않는다.
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const MIGRATIONS_DIR = path.join(process.cwd(), 'drizzle')

/** `drizzle/*.sql`의 문장. 파일 이름 순서다. 하위 폴더(postgres-archive)는 보지 않는다. */
export async function migrationStatements(): Promise<string[]> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((file) =>
    file.endsWith('.sql')
  )
  const statements: string[] = []
  for (const file of files.sort()) {
    const content = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8')
    statements.push(...content.split('--> statement-breakpoint'))
  }
  return statements.map((statement) => statement.trim()).filter(Boolean)
}

/** 마이그레이션을 모두 적용한 빈 D1을 메모리에 띄운다. 다 쓰면 `dispose`로 workerd를 끈다. */
export async function openMemoryD1(): Promise<{
  d1: D1Database
  dispose: () => Promise<void>
}> {
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch: () => new Response(null) }',
      d1Databases: { DB: 'memory' },
    })
  )
  const d1 = (await miniflare.getD1Database('DB')) as unknown as D1Database
  await d1.batch(
    (await migrationStatements()).map((statement) => d1.prepare(statement))
  )
  return { d1, dispose: () => miniflare.dispose() }
}
