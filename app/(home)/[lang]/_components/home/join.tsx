import { Fragment } from 'react'
import type { Locale } from '@/lib/i18n'
import BracketPoster from '@/app/components/site/bracket-poster'
import ButtonLink, { buttonClasses } from '@/app/components/site/button-link'
import ExternalLink from '@/app/components/site/external-link'
import SectionTag from '@/app/components/site/section-tag'
import { landingCopy } from '@/lib/contents/site-copy'
import { CHANNELS } from '@/lib/site/channels'
import { localeHref } from '@/lib/site/routes'

/** 움직임 줄이기에서는 괄호가 처음부터 닫히며, 제목 단어 래퍼는 join 장면의 마지막 연출에 쓰인다.
 * 헤더와 히어로가 `#join-title`로 연결하므로 id를 바꾸지 않는다. */
export default function Join({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].join

  return (
    <section aria-labelledby="join-title" data-scene="join" className="join">
      <div className="join-inner">
        <SectionTag>{copy.tag}</SectionTag>
        <div className="join-mark">
          <span aria-hidden="true" className="join-bracket" data-side="left">
            <BracketPoster side="left" />
          </span>
          <h2 id="join-title" className="join-title">
            {copy.title.split(' ').map((word, index) => (
              <Fragment key={index}>
                {index > 0 && ' '}
                <span className="join-word">{word}</span>
              </Fragment>
            ))}
          </h2>
          <span aria-hidden="true" className="join-bracket" data-side="right">
            <BracketPoster side="right" />
          </span>
        </div>
        <p className="join-lead">{copy.lead}</p>
        <dl className="join-facts">
          {copy.facts.map(({ term, description }) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
        <ul className="join-actions">
          <li>
            <ExternalLink
              href={CHANNELS.instagram}
              className={buttonClasses('stageSolid')}
              data-analytics="join_instagram"
            >
              {copy.instagram}
            </ExternalLink>
          </li>
          <li>
            <ExternalLink
              href={CHANNELS.linkedin}
              className={buttonClasses('stageOutline')}
              data-analytics="join_linkedin"
            >
              {copy.linkedin}
            </ExternalLink>
          </li>
          <li>
            <ButtonLink
              href={localeHref(lang, '/calendar')}
              tone="stageOutline"
              data-analytics="join_calendar"
            >
              {copy.calendar}
            </ButtonLink>
          </li>
        </ul>
        <div className="join-partner">
          <p>{copy.partner}</p>
          <a
            href={`mailto:${CHANNELS.email}`}
            className={buttonClasses('stageOutline')}
            data-analytics="join_email"
          >
            {CHANNELS.email}
          </a>
        </div>
      </div>
    </section>
  )
}
