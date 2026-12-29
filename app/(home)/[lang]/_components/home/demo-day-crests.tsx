import type { Locale } from '@/lib/i18n'
import SiteImage from '@/app/components/site-image'
import { landingCopy } from '@/lib/contents/site-copy'

export default function DemoDayCrests({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].programArt

  return (
    <div className="program-art program-crests">
      <SiteImage
        src="/logos/yonsei-university.svg"
        alt={copy.yonsei}
        width={262}
        height={262}
        className="program-crest"
      />
      <span aria-hidden="true" className="program-crests-cross">
        ×
      </span>
      <SiteImage
        src="/logos/korea-university.svg"
        alt={copy.korea}
        width={200}
        height={269}
        className="program-crest"
      />
    </div>
  )
}
