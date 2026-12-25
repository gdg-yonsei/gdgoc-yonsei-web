// workerd의 `cloudflare:workers` 모듈 중 앱이 쓰는 부분만 선언한다. @cloudflare/workers-types 전체를 전역으로
// 넣으면 DOM·Node 타입과 겹치므로, drizzle-orm/d1이 이름으로 찾는 두 타입만 전역에 둔다.
type D1Database = import('@cloudflare/workers-types').D1Database
type D1Result<T = unknown> = import('@cloudflare/workers-types').D1Result<T>

// Workers 타입의 Response·ReadableStream은 DOM의 것과 달라 섞어 쓸 수 없다. 쓰는 메서드만 DOM 타입으로 적는다.
interface ImageTransformer {
  transform: (options: {
    width: number
    height: number
    fit: 'cover' | 'scale-down'
  }) => ImageTransformer
  output: (options: {
    format: 'image/jpeg' | 'image/webp'
    quality: number
    anim?: boolean
  }) => Promise<{ response: () => Response }>
}

interface WorkerBindings {
  DB: D1Database
  ASSETS: { fetch: (url: string) => Promise<Response> }
  IMAGES: {
    info: (
      image: ReadableStream<Uint8Array>
    ) => Promise<{ width: number; height: number }>
    input: (image: ReadableStream<Uint8Array>) => ImageTransformer
  }
}

declare module 'cloudflare:workers' {
  export const env: WorkerBindings
}
