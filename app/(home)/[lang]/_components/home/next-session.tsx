import Link from 'next/link'
import ArrowRightIcon from '@heroicons/react/24/outline/ArrowRightIcon'
import type { Locale } from '@/lib/i18n'
import Chip from '@/app/components/site/chip'
import { landingCopy } from '@/lib/contents/site-copy'
import { formatLogStamp, toKstIso } from '@/lib/format/datetime'
import type { CalendarSession } from '@/lib/site/calendar'
import { localeHref } from '@/lib/site/routes'
import { sessionLocation, sessionTitle } from '@/lib/site/session-log'

/** 열리기 전 세션은 공개 상세 페이지가 없으므로 캘린더로 연결한다. */
export default function NextSession({
  session,
  lang,
}: {
  session: CalendarSession | null
  lang: Locale
}) {
  const { log, join } = landingCopy[lang]
  const location = session && sessionLocation(session, lang)

  return (
    <div className="next-session">
      <h3 className="log-subtitle">{log.next}</h3>
      {session ? (
        <div className="next-session-main">
          <p className="log-stamp">
            <time dateTime={toKstIso(session.startAt)}>
              {formatLogStamp(session.startAt, lang)}
            </time>
          </p>
          <h4 className="log-title">{sessionTitle(session, lang)}</h4>
          <div className="log-meta">
            {session.partName && <Chip hue="outline">{session.partName}</Chip>}
            {location && <span>{location}</span>}
          </div>
        </div>
      ) : (
        <p className="next-session-main">{log.nextEmpty}</p>
      )}
      <Link
        href={localeHref(lang, '/calendar')}
        transitionTypes={['nav-forward']}
        className="home-more"
      >
        {join.calendar}
        <ArrowRightIcon aria-hidden="true" className="size-4" />
      </Link>
    </div>
  )
}
