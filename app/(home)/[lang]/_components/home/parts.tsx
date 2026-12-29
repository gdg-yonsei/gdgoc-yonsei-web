import { Suspense } from 'react'
import type { Locale } from '@/lib/i18n'
import SectionTag from '@/app/components/site/section-tag'
import { partsSectionContent } from '@/lib/contents/parts-section'
import { landingCopy } from '@/lib/contents/site-copy'
import { partHue } from '@/lib/site/labels'
import PartGlyph, { type PartGlyphKind } from './part-glyph'
import { PartSessionsLink } from './session-links'

const GLYPHS: Record<string, PartGlyphKind> = {
  'Front-End': 'layout',
  'Back-End': 'layers',
  'ML/AI': 'graph',
  Cloud: 'mesh',
  'UI/UX': 'curve',
  DevRel: 'rings',
}

export default function Parts({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].parts

  return (
    <section
      aria-labelledby="parts-title"
      data-scene="parts"
      className="home-section"
    >
      <div className="home-section-head">
        <SectionTag>{copy.tag}</SectionTag>
        <h2 id="parts-title" className="home-section-title">
          {copy.title}
        </h2>
        <p className="home-section-intro">{copy.intro}</p>
      </div>
      <ul className="part-grid">
        {partsSectionContent.map((part) => (
          <li
            key={part.title}
            className="part-module reveal"
            data-hue={partHue(part.title)}
          >
            <PartGlyph kind={GLYPHS[part.title] ?? 'layout'} />
            <h3 className="part-title">
              {part.fullName ? (
                <>
                  {part.fullName}{' '}
                  <span className="part-short">{part.title}</span>
                </>
              ) : (
                part.title
              )}
            </h3>
            <p className="part-body">{part.content[lang]}</p>
            <Suspense
              fallback={<span aria-hidden="true" className="part-link" />}
            >
              <PartSessionsLink
                lang={lang}
                part={part.title}
                fullName={part.fullName}
              />
            </Suspense>
          </li>
        ))}
      </ul>
    </section>
  )
}
