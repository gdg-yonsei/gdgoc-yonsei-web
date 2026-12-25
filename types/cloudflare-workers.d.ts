// workerd의 `cloudflare:workers` 모듈 중 앱이 쓰는 부분만 선언한다. @cloudflare/workers-types 전체를 전역으로
// 넣으면 DOM·Node 타입과 겹치므로, drizzle-orm/d1이 이름으로 찾는 두 타입만 전역에 둔다.
type D1Database = import('@cloudflare/workers-types').D1Database
type D1Result<T = unknown> = import('@cloudflare/workers-types').D1Result<T>

interface WorkerBindings {
  DB: D1Database
}

declare module 'cloudflare:workers' {
  export const env: WorkerBindings
}
