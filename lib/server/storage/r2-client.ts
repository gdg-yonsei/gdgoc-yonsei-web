// R2 클라이언트 생성은 네트워크 호출을 테스트에서 대체할 수 있도록 분리한다.
import 'server-only'

import { S3Client } from '@aws-sdk/client-s3'
import { getR2ClientEnv } from '@/lib/server/env'

const r2Env = getR2ClientEnv()
// e2e만 넣는다. Miniflare의 로컬 R2를 같은 S3 요청으로 쓴다(tests/e2e/setup/worker-env.ts).
const localEndpoint = process.env.R2_LOCAL_ENDPOINT

export const r2Client = new S3Client({
  region: 'auto',
  endpoint:
    localEndpoint ??
    `https://${r2Env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  forcePathStyle: localEndpoint !== undefined,
  // 켜 두면 2MB 이상을 보낼 때마다 `100-continue`를 6초 기다린다. workerd의 node:https는 이 응답을 알려 주지 않는다.
  expectContinueHeader: false,
  credentials: {
    accessKeyId: r2Env.R2_ACCESS_KEY,
    secretAccessKey: r2Env.R2_SECRET_KEY,
  },
})
