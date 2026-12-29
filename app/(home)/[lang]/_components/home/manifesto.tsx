import type { CSSProperties } from 'react'
import type { Locale } from '@/lib/i18n'
import ExternalLink from '@/app/components/site/external-link'
import SectionTag from '@/app/components/site/section-tag'
import GDGLogo from '@/app/components/svg/gdg-logo'
import { aboutSectionContents } from '@/lib/contents/about-section'
import { landingCopy } from '@/lib/contents/site-copy'
import { CHANNELS } from '@/lib/site/channels'

export default function Manifesto({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].manifesto
  const words = copy.statement.split(' ')

  return (
    <section
      aria-labelledby="manifesto-title"
      data-scene="manifesto"
      className="home-section"
    >
      <div className="home-section-head">
        <SectionTag>{copy.tag}</SectionTag>
        <h2 id="manifesto-title" className="manifesto-kicker">
          {copy.title}
        </h2>
      </div>
      <p
        className="manifesto-statement"
        style={{ '--n': words.length } as CSSProperties}
      >
        {words.map((word, index) => (
          <span
            key={index}
            className="manifesto-word"
            style={{ '--i': index } as CSSProperties}
          >
            {word}{' '}
          </span>
        ))}
      </p>
      <div className="manifesto-body">
        <ul className="facts reveal">
          {copy.facts.map((fact) => (
            <li key={fact.lead} className="fact">
              <p className="fact-lead">{fact.lead}</p>
              <p>{fact.body}</p>
            </li>
          ))}
        </ul>
        <aside
          aria-labelledby="gdg-aside-title"
          className="manifesto-aside reveal"
        >
          <GDGLogo
            svgKey="manifesto"
            aria-hidden="true"
            className="h-7 w-auto self-start"
          />
          <h3 id="gdg-aside-title" className="manifesto-aside-title">
            {copy.asideTitle}
          </h3>
          <p>{aboutSectionContents.gdg[lang]}</p>
          <ExternalLink href={CHANNELS.chapter} className="home-more">
            {copy.asideLink}
          </ExternalLink>
        </aside>
      </div>
    </section>
  )
}
