import type { ReactNode } from 'react'
import Link from 'next/link'
import ArrowRightIcon from '@heroicons/react/24/outline/ArrowRightIcon'
import type { Locale } from '@/lib/i18n'
import { landingCopy } from '@/lib/contents/site-copy'
import { fillTemplate } from '@/lib/format/text'
import { getCachedSessionVisibilityBucket } from '@/lib/server/cache/session-visibility'
import { getSessionArchive } from '@/lib/server/queries/public/sessions'
import type { SessionCategory } from '@/lib/site/labels'
import { matchingPartNames } from '@/lib/site/part-names'
import { localeHref } from '@/lib/site/routes'

// 공개 세션이 없는 분류나 파트로 가면 빈 목록이 열리므로, 기록이 있을 때만 링크를 보여 준다.
// 쿼리 변형마다 prefetch하면 예산을 낭비하므로 prefetch하지 않는다.
const readArchive = async () =>
  getSessionArchive(await getCachedSessionVisibilityBucket())

export async function CategorySessionsLink({
  lang,
  category,
  children,
}: {
  lang: Locale
  category: SessionCategory
  children: ReactNode
}) {
  const archive = await readArchive()
  if (!archive.some((session) => session.category === category)) return null

  return (
    <Link
      href={`${localeHref(lang, '/session')}?category=${category}`}
      prefetch={false}
      className="home-more"
    >
      {children}
      <ArrowRightIcon aria-hidden="true" className="size-4" />
    </Link>
  )
}

/** `fullName`은 약칭 대신 전체 이름으로 저장된 파트도 찾는다. */
export async function PartSessionsLink({
  lang,
  part,
  fullName,
}: {
  lang: Locale
  part: string
  fullName?: string
}) {
  const archive = await readArchive()
  const stored = matchingPartNames(
    fullName ? [part, fullName] : [part],
    archive.map((session) => session.partName)
  )
  if (stored.length === 0) return null

  return (
    <Link
      href={`${localeHref(lang, '/session')}?part=${encodeURIComponent(stored.join(','))}`}
      prefetch={false}
      className="part-link"
    >
      {fillTemplate(landingCopy[lang].parts.partLink, { part })}
    </Link>
  )
}
