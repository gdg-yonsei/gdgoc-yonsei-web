/** 옮기기 전의 Postgres 스키마를 메모리에 띄운다. 보관한 마이그레이션(drizzle/postgres-archive)을 모두 적용한다. */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const ARCHIVE_DIR = path.join(process.cwd(), 'drizzle/postgres-archive')

export async function openArchivedPostgres(): Promise<PGlite> {
  const client = new PGlite()
  const files = (await readdir(ARCHIVE_DIR)).filter((file) =>
    file.endsWith('.sql')
  )
  for (const file of files.sort()) {
    await client.exec(await readFile(path.join(ARCHIVE_DIR, file), 'utf8'))
  }
  return client
}
