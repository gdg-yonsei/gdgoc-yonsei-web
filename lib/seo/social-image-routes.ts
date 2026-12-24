// 무거운 소셜 이미지 렌더러는 메타데이터 생성 대신 이미지 요청 시에만 불러온다.
import 'server-only'

import {
  getProjectSocialImageContent,
  getSessionSocialImageContent,
  getSocialImageAlt,
  type SocialImageContent,
} from '@/lib/seo/social-image-data'
import { isLocale } from '@/lib/i18n'
import {
  SOCIAL_IMAGE_CONTENT_TYPE,
  SOCIAL_IMAGE_SIZE,
} from '@/lib/seo/social-image-config'

export type SessionSocialImageParams = {
  lang: string
  generation: string
  sessionId: string
}

export type ProjectSocialImageParams = {
  lang: string
  generation: string
  projectId: string
}

/**
 * 이미지 메타데이터. ID에 버전을 넣어 내용이 바뀌면 이미지 URL도 바뀌게 한다.
 * 항목이 없으면 빈 목록이라 Next가 그 아래 모든 이미지 URL에 404로 답한다(기본 카드를 그리지 않는다).
 */
function imageMetadata(content: SocialImageContent | null) {
  return content
    ? [
        {
          id: content.version,
          alt: getSocialImageAlt(content),
          size: SOCIAL_IMAGE_SIZE,
          contentType: SOCIAL_IMAGE_CONTENT_TYPE,
        },
      ]
    : []
}

async function socialImageResponse(content: SocialImageContent | null) {
  if (!content) {
    return new Response('Not Found', { status: 404 })
  }

  const { createSocialImageResponse } = await import('@/lib/seo/social-image')
  return createSocialImageResponse(content)
}

export async function generateSessionSocialImageMetadata(
  params: SessionSocialImageParams
) {
  // `[lang]`은 /api, /fonts 같은 접두사도 받으므로 지원 언어가 아니면 이미지가 없다.
  if (!isLocale(params.lang)) {
    return []
  }

  return imageMetadata(
    await getSessionSocialImageContent({
      locale: params.lang,
      generation: params.generation,
      sessionId: params.sessionId,
    })
  )
}

export async function renderSessionSocialImage(
  params: Promise<SessionSocialImageParams>,
  id: Promise<string | number>
) {
  const [{ lang, generation, sessionId }] = await Promise.all([params, id])

  return socialImageResponse(
    isLocale(lang)
      ? await getSessionSocialImageContent({
          locale: lang,
          generation,
          sessionId,
        })
      : null
  )
}

export async function generateProjectSocialImageMetadata(
  params: ProjectSocialImageParams
) {
  if (!isLocale(params.lang)) {
    return []
  }

  return imageMetadata(
    await getProjectSocialImageContent({
      locale: params.lang,
      generation: params.generation,
      projectId: params.projectId,
    })
  )
}

export async function renderProjectSocialImage(
  params: Promise<ProjectSocialImageParams>,
  id: Promise<string | number>
) {
  const [{ lang, generation, projectId }] = await Promise.all([params, id])

  return socialImageResponse(
    isLocale(lang)
      ? await getProjectSocialImageContent({
          locale: lang,
          generation,
          projectId,
        })
      : null
  )
}
