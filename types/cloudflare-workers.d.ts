// workerd의 `cloudflare:workers` 모듈 중 앱이 쓰는 부분만 선언한다. @cloudflare/workers-types 전체를 전역으로
// 넣으면 DOM·Node 타입과 겹치므로, drizzle-orm/d1과 Durable Object, 백업이 쓰는 타입만 전역에 둔다.
type D1Database = import('@cloudflare/workers-types').D1Database
type D1Result<T = unknown> = import('@cloudflare/workers-types').D1Result<T>
type DurableObjectId = import('@cloudflare/workers-types').DurableObjectId
type DurableObjectState = import('@cloudflare/workers-types').DurableObjectState
type R2MultipartUpload = import('@cloudflare/workers-types').R2MultipartUpload
type R2UploadedPart = import('@cloudflare/workers-types').R2UploadedPart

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
  BACKUPS: {
    createMultipartUpload: (key: string) => Promise<R2MultipartUpload>
  }
  /** 시험 배포에는 없다. */
  EMAIL?: import('@cloudflare/workers-types').SendEmail
  RATE_LIMITER: {
    idFromName: (name: string) => DurableObjectId
    idFromString: (id: string) => DurableObjectId
    get: (id: DurableObjectId) => {
      consume: (
        requests: import('@/lib/server/rate-limit/windows').RateWindow[]
      ) => Promise<import('@/lib/server/rate-limit/windows').RateDecision>
      lastRejectedAt: () => Promise<number | null>
    }
  }
  ASSETS: { fetch: (url: string, init?: RequestInit) => Promise<Response> }
  IMAGES: {
    info: (
      image: ReadableStream<Uint8Array>
    ) => Promise<{ width: number; height: number }>
    input: (image: ReadableStream<Uint8Array>) => ImageTransformer
  }
}

declare module 'cloudflare:workers' {
  export const env: WorkerBindings
  export class DurableObject {
    constructor(ctx: DurableObjectState, env: WorkerBindings)
    protected ctx: DurableObjectState
  }
}
