import { Suspense, type CSSProperties } from 'react'
import Link from 'next/link'
import ArrowRightIcon from '@heroicons/react/24/outline/ArrowRightIcon'
import type { Locale } from '@/lib/i18n'
import ExternalLink from '@/app/components/site/external-link'
import SectionTag from '@/app/components/site/section-tag'
import { activitySectionContents } from '@/lib/contents/activity-section'
import { landingCopy, type ProgramKey } from '@/lib/contents/site-copy'
import type { Hue, SessionCategory } from '@/lib/site/labels'
import { localeHref } from '@/lib/site/routes'
import BridgeFlags from './bridge-flags'
import DemoDayCrests from './demo-day-crests'
import ProgramStackFit from './program-stack-fit'
import ScFunnel from './sc-funnel'
import { CategorySessionsLink } from './session-links'

/** `category`가 있는 프로그램은 그 분류의 공개 세션으로 연결한다. */
const PROGRAMS: ReadonlyArray<{
  key: ProgramKey
  hue: Hue
  category?: SessionCategory
}> = [
  { key: 'T19', hue: 'red', category: 'tech_talk' },
  { key: 'Part Session', hue: 'green', category: 'part_session' },
  { key: 'oTP', hue: 'blue' },
  { key: 'Solution Challenge', hue: 'yellow' },
  { key: 'Yonsei X Korea Demo Day', hue: 'red', category: 'demo_day' },
  { key: 'The Bridge Hackathon', hue: 'green', category: 'hackathon' },
]

// 출처: docs/content-provenance.md
const SOLUTION_CHALLENGE_RESULTS =
  'https://sites.google.com/view/gdeveloperskorea/gdg-on-campus/solution-challenge/2023-top-100-%EC%88%98%EC%83%81%EC%9E%91-%EB%B0%8F-%EB%8D%B0%EB%AA%A8'

const DESCRIPTIONS = new Map(
  activitySectionContents.map((activity) => [activity.key, activity.content])
)

/** 카드는 넓고 충분히 높은 화면에서만 쌓이고, 휴대폰·움직임 줄이기에서는 일반 목록으로 표시한다. */
export default function Programs({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].programs

  return (
    <section
      aria-labelledby="programs-title"
      data-scene="programs"
      className="home-section"
    >
      <div className="home-section-head">
        <SectionTag>{copy.tag}</SectionTag>
        <h2 id="programs-title" className="home-section-title">
          {copy.title}
        </h2>
        <p className="home-section-intro">{copy.intro}</p>
      </div>
      <ProgramStackFit>
        {PROGRAMS.map(({ key, hue, category }, index) => (
          <li
            key={key}
            className="program-card"
            data-hue={hue}
            style={{ '--i': index } as CSSProperties}
          >
            <article className="program-inner">
              <div className="program-copy">
                <p className="program-kicker">{copy.kickers[key]}</p>
                <h3 className="program-title">{copy.titles[key]}</h3>
                <p className="program-body">{DESCRIPTIONS.get(key)?.[lang]}</p>
                <div className="program-more">
                  {category && (
                    <Suspense
                      fallback={
                        <span aria-hidden="true" className="home-more" />
                      }
                    >
                      <CategorySessionsLink lang={lang} category={category}>
                        {copy.links[key]}
                      </CategorySessionsLink>
                    </Suspense>
                  )}
                  {key === 'oTP' && (
                    <Link
                      href={localeHref(lang, '/project')}
                      transitionTypes={['nav-forward']}
                      className="home-more"
                    >
                      {copy.links[key]}
                      <ArrowRightIcon aria-hidden="true" className="size-4" />
                    </Link>
                  )}
                  {key === 'Solution Challenge' && (
                    <ExternalLink
                      href={SOLUTION_CHALLENGE_RESULTS}
                      className="home-more"
                    >
                      {copy.links[key]}
                    </ExternalLink>
                  )}
                </div>
              </div>
              {key === 'Solution Challenge' && <ScFunnel lang={lang} />}
              {key === 'Yonsei X Korea Demo Day' && (
                <DemoDayCrests lang={lang} />
              )}
              {key === 'The Bridge Hackathon' && <BridgeFlags lang={lang} />}
            </article>
          </li>
        ))}
      </ProgramStackFit>
    </section>
  )
}
