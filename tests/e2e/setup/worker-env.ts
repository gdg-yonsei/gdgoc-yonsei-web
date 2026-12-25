import path from 'node:path'

/**
 * e2e Worker의 설정값. 모두 가짜이고 셸이나 .env의 값보다 우선한다. 진짜 Resend·R2 키가 테스트에 섞이면 실제
 * 메일이 나가거나 운영 버킷을 고칠 수 있기 때문이다.
 */
export const E2E_PORT = Number(process.env.PORT ?? 3100)

// WebAuthn은 IP를 신뢰 당사자 ID로 받지 않으므로 127.0.0.1이 아니라 localhost를 쓴다.
export const E2E_BASE_URL = `http://localhost:${E2E_PORT.toString()}`

/** 이 포트의 로컬 D1·R2 상태. serve-worker.ts가 띄울 때마다 비운다. */
export const E2E_STATE_DIR = path.resolve(
  '.cloudflare/e2e',
  E2E_PORT.toString()
)

export const FAKE_RESEND_PORT = E2E_PORT + 400
export const FAKE_RESEND_URL = `http://localhost:${FAKE_RESEND_PORT.toString()}`

export const E2E_AUTH_SECRET = 'test-secret-at-least-32-characters-long'

/** 로컬 R2의 S3 주소. 빌드할 때 넣은 열쇠로만 열린다(build-worker.ts). */
export const localR2Endpoint = (origin: string) =>
  `${origin}/cdn-cgi/local/r2/s3`

export const E2E_WORKER_ENV = {
  BETTER_AUTH_SECRET: E2E_AUTH_SECRET,
  BETTER_AUTH_URL: E2E_BASE_URL,
  NEXT_PUBLIC_SITE_URL: E2E_BASE_URL,
  NEXT_PUBLIC_IMAGE_URL: 'https://cdn.example/',
  GITHUB_CLIENT_ID: 'test-github-client-id',
  GITHUB_CLIENT_SECRET: 'test-github-client-secret',
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
  CLOUDFLARE_ACCOUNT_ID: 'test-account',
  R2_ACCESS_KEY: 'test-access-key',
  R2_SECRET_KEY: 'test-secret-key',
  R2_BUCKET_NAME: 'test-bucket',
  R2_LOCAL_ENDPOINT: localR2Endpoint(E2E_BASE_URL),
  RESEND_API_KEY: 'test-resend-key',
  // resend SDK가 읽는 이름이다. 배포 설정에는 없다(build-worker.ts가 e2e 빌드에만 더한다).
  RESEND_BASE_URL: FAKE_RESEND_URL,
  // Search Console은 연결하지 않는다. 셸에 값이 있어도 넘기지 않는다.
  GSC_CLIENT_EMAIL: undefined,
  GSC_PRIVATE_KEY: undefined,
  GSC_SITE_URL: undefined,
}
