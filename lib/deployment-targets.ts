/**
 * 배포 대상마다 다른 이름과 주소. 빌드 모드(`--mode`)가 대상을 정하고, Worker 설정(cloudflare.config.ts)과 번들에 박히는
 * `NEXT_PUBLIC_*`(vite.config.ts)가 같은 표를 읽는다. 그래서 한쪽만 다른 대상의 값을 가진 빌드는 나올 수 없다.
 * 이 표에 없는 모드(development, e2e)는 환경 변수를 쓰고 배포 주소를 갖지 않는다.
 */
import { D1_DATABASE } from '../db/d1-database.ts'

/** 옛 사이트도 쓰는 운영 이미지 버킷. 마지막 데이터 복사가 끝나기 전에는 지우거나 고치지 않는다(storage/removal-gate.ts). */
export const PRODUCTION_IMAGE_BUCKET = 'gdgoc-yonsei'

/** 검색에 나와야 하는 유일한 호스트. 다른 호스트의 응답에는 noindex를 붙인다(worker/index.ts). */
export const CANONICAL_HOST = 'gdgoc.yonsei.ac.kr'

/** 학교 도메인이 CNAME으로 가리키는 호스트. 사이트의 주소로 쓰지 않는다. */
export const ALIAS_HOST = 'gdgoc.moveto.kr'

/** 모든 메일의 발신자. Cloudflare Email Service에 등록한 도메인이어야 한다. */
export const EMAIL_SENDER = {
  name: 'GDGoC Yonsei',
  email: 'gdgoc.yonsei@moveto.kr',
}

/** 배포용이 아닌 빌드(로컬, e2e)의 이름. 실수로 올려도 운영 Worker를 덮어쓰지 않게 다르게 둔다. */
export const LOCAL_WORKER = 'gdgoc-yonsei-web-local'

export type DeploymentTarget = {
  worker: string
  database: { name: string; id?: string }
  responseBucket: string
  backupBucket: string
  imageBucket: string
  imageUrl: string
  siteUrl: string
}

const PRODUCTION: DeploymentTarget = {
  worker: 'gdgoc-yonsei-web',
  database: D1_DATABASE,
  responseBucket: 'gdgoc-yonsei-response-store',
  backupBucket: 'gdgoc-yonsei-db-backup',
  imageBucket: PRODUCTION_IMAGE_BUCKET,
  imageUrl: 'https://image.gdgyonsei.moveto.kr',
  siteUrl: `https://${CANONICAL_HOST}`,
}

export const PREVIEW_HOST = 'gdgoc-preview.moveto.kr'

/** 가짜 데이터만 두는 시험 배포. 운영의 DB·버킷·메일·Search Console에 닿지 않는다. */
const PREVIEW: DeploymentTarget = {
  worker: 'gdgoc-yonsei-web-preview',
  database: { name: 'gdgoc-yonsei-db-preview' },
  responseBucket: 'gdgoc-yonsei-preview-response-store',
  backupBucket: 'gdgoc-yonsei-preview-db-backup',
  imageBucket: 'gdgoc-yonsei-dev',
  imageUrl: 'https://dev.image.gdgyonsei.moveto.kr',
  siteUrl: `https://${PREVIEW_HOST}`,
}

export function deploymentTarget(
  mode: string | undefined
): DeploymentTarget | null {
  if (mode === 'production') return PRODUCTION
  if (mode === 'preview') return PREVIEW
  return null
}

/** 빌드가 번들에 박는 값. 셸이나 .env에 다른 값이 있어도 배포 빌드에서는 이 값을 쓴다. */
export function applyTargetEnv(
  mode: string | undefined,
  env: NodeJS.ProcessEnv = process.env
) {
  const target = deploymentTarget(mode)
  if (!target) return
  env.NEXT_PUBLIC_SITE_URL = target.siteUrl
  env.NEXT_PUBLIC_IMAGE_URL = target.imageUrl
}
