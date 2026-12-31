// 파일을 직접 보낼 수 없는 MCP 클라이언트(Claude 앱 등)를 위한 업로드. 사용자가 링크를 열어 올리고(/auth/image-upload),
// 도구가 그 사람의 업로드 기록에서 URL을 찾는다. 링크에는 아무 권한이 없다. 화면이 로그인과 권한을 확인한다.
import 'server-only'

import { getAuthEnv } from '@/lib/server/env-core'
import { publicImageUrl } from '@/lib/server/storage/object-key'
import {
  ok,
  type Actor,
  type ServiceResult,
} from '@/lib/server/services/admin/types'
import {
  IMAGE_TARGETS,
  authorizeTarget,
  type ImageTarget,
} from '@/lib/server/services/admin/images/shared'
import {
  inGroups,
  isStoredImage,
} from '@/lib/server/services/admin/images/verify'
import { findRecentWebUploads } from '@/lib/server/uploads/upload-records'
import { MAX_IMAGES } from '@/lib/validations/limits'

const UPLOAD_PAGE = '/auth/image-upload'
/** 한 번에 돌려주는 이미지 수. 세션·프로젝트 하나에 넣을 수 있는 본문 이미지 수와 같다. */
const MAX_LISTED_UPLOADS = MAX_IMAGES
const DAY_MS = 24 * 60 * 60 * 1000

export function parseImageTarget(value: unknown): ImageTarget | null {
  return IMAGE_TARGETS.find((target) => target === value) ?? null
}

export function imageUploadPath(target: ImageTarget): string {
  return `${UPLOAD_PAGE}?target=${target}`
}

/** 업로드 화면에 로그인 없이 온 사람을 보낼 로그인 주소. */
export function imageUploadSignInPath(target: ImageTarget): string {
  return `/auth/sign-in?image_upload=${target}`
}

/** 로그인 화면이 받은 쿼리에서, 로그인 뒤 돌아갈 업로드 화면 경로를 만든다. 다른 경로는 만들 수 없다. */
export function imageUploadReturnPath(
  params: Record<string, string | string[] | undefined>
): string | null {
  const target = parseImageTarget(params.image_upload)
  return target && imageUploadPath(target)
}

// eslint-disable-next-line @typescript-eslint/require-await -- 도구의 run은 Promise를 돌려준다.
export async function getImageUploadLink(
  actor: Actor,
  { target }: { target: ImageTarget }
): Promise<ServiceResult<unknown>> {
  const authorization = authorizeTarget(actor, target)
  if (!authorization.ok) return authorization

  return ok({
    uploadUrl: new URL(imageUploadPath(target), getAuthEnv().BETTER_AUTH_URL)
      .href,
    since: new Date().toISOString(),
    next: 'Give the user uploadUrl. After they say the upload is done, call list_uploaded_images with the same target and since.',
  })
}

/** 본인이 `since` 뒤에 웹에서 올린 이미지. 오래된 것부터, 최근 것 `MAX_LISTED_UPLOADS`개까지. */
export async function listUploadedImages(
  actor: Actor,
  input: { target: ImageTarget; since?: string | undefined }
): Promise<ServiceResult<unknown>> {
  const authorization = authorizeTarget(actor, input.target)
  if (!authorization.ok) return authorization

  const found = await findRecentWebUploads({
    userId: actor.userId,
    // 프로필 이미지의 키에는 멤버 id가 들어 있다. LEAD가 다른 멤버에게 올린 사진은 뺀다.
    keyPrefix:
      input.target === 'users' ? `users/${actor.userId}/` : `${input.target}/`,
    since: input.since ? new Date(input.since) : new Date(Date.now() - DAY_MS),
    limit: MAX_LISTED_UPLOADS + 1,
  })
  const uploads = found.slice(-MAX_LISTED_UPLOADS)
  // 기록은 주소를 발급할 때 남는다. 파일이 실제로 올라온 것만 돌려준다.
  const stored = await inGroups(uploads, ({ objectKey }) =>
    isStoredImage(objectKey)
  )
  return ok({
    images: uploads
      .filter((_, index) => stored[index])
      .map(({ objectKey, createdAt }) => ({
        url: publicImageUrl(objectKey),
        objectKey,
        uploadedAt: createdAt.toISOString(),
      })),
    unfinished: stored.filter((isStored) => !isStored).length,
    olderNotListed: found.length > uploads.length,
  })
}
