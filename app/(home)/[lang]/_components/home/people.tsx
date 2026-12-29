import { Suspense } from 'react'
import Link from 'next/link'
import ArrowRightIcon from '@heroicons/react/24/outline/ArrowRightIcon'
import type { Locale } from '@/lib/i18n'
import MemberAvatar from '@/app/components/site/member-avatar'
import SectionTag from '@/app/components/site/section-tag'
import { memberArchiveCopy } from '@/lib/contents/archive-copy'
import { landingCopy } from '@/lib/contents/site-copy'
import { countLabel, fillTemplate } from '@/lib/format/text'
import { getGenerationSummaries } from '@/lib/server/queries/public/generations'
import { getMembersByGeneration } from '@/lib/server/queries/public/members'
import { partHue } from '@/lib/site/labels'
import { memberName } from '@/lib/site/members'
import { generationPath, localeHref } from '@/lib/site/routes'

/** 구성원이 공개된 가장 최근 기수. 새 기수는 구성원을 등록하기 전까지 비어 있을 수 있다. */
async function newestCohort() {
  const generations = [...(await getGenerationSummaries())].sort((a, b) =>
    b.startDate.localeCompare(a.startDate)
  )
  for (const { name } of generations) {
    const members = await getMembersByGeneration(name)
    const parts = (members?.parts ?? []).filter(
      (part) => part.usersToParts.length > 0
    )
    if (parts.length > 0) return { name, parts }
  }
  return null
}

/** 파트별 인원과, 챕터가 이 페이지에 쓰도록 허락한 프로필 사진·이름. 연락처는 구성원 페이지에만 둔다. */
export async function PeopleSummary({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].people
  const { countOne, countMany } = memberArchiveCopy[lang]
  const cohort = await newestCohort()
  // 두 파트에 속한 구성원은 한 명으로 센다.
  const count = new Set(
    cohort?.parts.flatMap((part) => part.usersToParts.map((row) => row.userId))
  ).size

  return (
    <div className="people-body">
      <div className="people-lead">
        {cohort && (
          <p className="people-count">
            {fillTemplate(count === 1 ? copy.countOne : copy.countMany, {
              count,
              generation: cohort.name,
            })}
          </p>
        )}
        <Link
          href={localeHref(
            lang,
            cohort ? generationPath('member', cohort.name) : '/member'
          )}
          transitionTypes={['nav-forward']}
          className="home-more"
        >
          {copy.link}
          <ArrowRightIcon aria-hidden="true" className="size-4" />
        </Link>
      </div>
      {cohort && (
        <ul className="people-parts">
          {cohort.parts.map((part) => (
            <li key={part.id} data-hue={partHue(part.name)}>
              <h3 className="people-part">
                {/* 이름과 공백을 한 글자 묶음으로 둔다. 나뉘면 스크린 리더가 "ML/AI 1"과 "7명"을 붙여 읽는다. */}
                {`${part.name} `}
                <span>
                  {countLabel(part.usersToParts.length, countOne, countMany)}
                </span>
              </h3>
              <ul className="people-faces">
                {part.usersToParts.map(({ user }, index) => {
                  // 이름을 입력하지 않은 구성원은 학교 계정 이름 "홍길동(단과대학 학과)"으로 나오므로 소속은 뺀다.
                  const name = memberName(user, lang).replace(/\s*\(.*\)$/, '')
                  return (
                    // key는 페이지 데이터에 그대로 실리므로 회원 id를 쓰지 않는다. 순서는 바뀌지 않는다.
                    <li key={index}>
                      <MemberAvatar image={user.image} name={name} />
                      {name}
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PeopleSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="archive-skeleton people-pending"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <span key={index} className="skeleton-bar h-24 w-full" />
      ))}
    </div>
  )
}

/** 언어 전환이 `#people-title`로 도착할 수 있게 제목은 첫 HTML에 두고 명단만 나중에 채운다. */
export default function People({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].people

  return (
    <section
      aria-labelledby="people-title"
      data-scene="people"
      className="home-section people"
    >
      <div className="home-section-head">
        <SectionTag>{copy.tag}</SectionTag>
        <h2 id="people-title" className="home-section-title">
          {copy.title}
        </h2>
      </div>
      <Suspense fallback={<PeopleSkeleton label={copy.loading} />}>
        <PeopleSummary lang={lang} />
      </Suspense>
    </section>
  )
}
