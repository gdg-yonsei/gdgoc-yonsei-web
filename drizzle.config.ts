import { defineConfig } from 'drizzle-kit'

// SQL만 만든다. 적용은 `cf d1 migrations apply --dir drizzle`이 `drizzle/*.sql`을 이름 순서로 한다.
// PostgreSQL 시절의 마이그레이션은 데이터를 옮기는 스크립트가 쓰도록 `drizzle/postgres-archive`에 남겨 둔다.
export default defineConfig({
  out: './drizzle',
  schema: './db/schema',
  dialect: 'sqlite',
})
