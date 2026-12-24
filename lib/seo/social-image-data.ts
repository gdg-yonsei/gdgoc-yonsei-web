import 'server-only'

import type { Locale } from '@/lib/i18n'
import { getCachedSessionVisibilityBucket } from '@/lib/server/cache/session-visibility'
import { getProjectById } from '@/lib/server/queries/public/projects'
import { getSessionById } from '@/lib/server/queries/public/sessions'
import {
  formatInstantDate,
  formatSessionShortDate,
} from '@/lib/format/datetime'
import { isPlaceholderImage } from '@/lib/site/images'
import { projectTitle } from '@/lib/site/project-showcase'
import { sessionTitle } from '@/lib/site/session-log'
import { categoryLabel, isSessionCategory } from '@/lib/site/labels'

/** 소셜 카드 내용. `version`은 원본 행이 바뀔 때마다 달라져 이미지 URL과 캐시 키에 쓰인다. */
export type SocialImageContent = {
  title: string
  generation: string
  category: string
  date: string
  representativeImage: string | null
  version: string
  locale: Locale
}

function versionFor(date: Date): string {
  return date.getTime().toString(36)
}

/**
 * 세션 소셜 카드 내용. 공개되지 않았거나 기수가 맞지 않으면 `null`이고 이미지 URL은 404가 된다.
 * 카드의 글자는 DB 값만 쓴다. URL의 기수 문자열을 그리면 아무 문장이나 공식 도메인의 이미지로 만들 수 있다.
 */
export async function getSessionSocialImageContent({
  locale,
  generation,
  sessionId,
}: {
  locale: Locale
  generation: string
  sessionId: string
}): Promise<SocialImageContent | null> {
  const visibilityBucket = await getCachedSessionVisibilityBucket()
  const session = await getSessionById(sessionId, visibilityBucket)
  const generationName = session?.part?.generation?.name

  if (!session || !generationName || generationName !== generation) {
    return null
  }

  return {
    title: sessionTitle(session, locale),
    generation: generationName,
    category: isSessionCategory(session.category)
      ? categoryLabel(session.category, locale)
      : locale === 'ko'
        ? '커뮤니티 행사'
        : 'Community Event',
    date: session.startAt
      ? formatSessionShortDate(session.startAt, locale)
      : '',
    representativeImage: isPlaceholderImage(session.mainImage)
      ? null
      : session.mainImage,
    version: versionFor(session.updatedAt),
    locale,
  }
}

/** 프로젝트 소셜 카드 내용. 없거나 기수가 맞지 않으면 `null`(세션 카드와 같은 규칙). */
export async function getProjectSocialImageContent({
  locale,
  generation,
  projectId,
}: {
  locale: Locale
  generation: string
  projectId: string
}): Promise<SocialImageContent | null> {
  const project = await getProjectById(projectId)

  if (!project || project.generation.name !== generation) {
    return null
  }

  return {
    title: projectTitle(project, locale),
    generation: project.generation.name,
    category: locale === 'ko' ? '프로젝트' : 'Project',
    date: formatInstantDate(project.updatedAt, locale),
    representativeImage: isPlaceholderImage(project.mainImage)
      ? null
      : project.mainImage,
    version: versionFor(project.updatedAt),
    locale,
  }
}

export function getSocialImageAlt(content: SocialImageContent): string {
  return [content.title, content.generation, content.category]
    .filter(Boolean)
    .join(' · ')
}
