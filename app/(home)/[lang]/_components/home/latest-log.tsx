import Link from 'next/link'
import ArrowRightIcon from '@heroicons/react/24/outline/ArrowRightIcon'
import type { Locale } from '@/lib/i18n'
import EmptyState from '@/app/components/site/empty-state'
import RevealSuspense from '@/app/components/site/reveal-suspense'
import SectionTag from '@/app/components/site/section-tag'
import SessionRow from '@/app/components/site/session-log/session-row'
import { sessionArchiveCopy } from '@/lib/contents/archive-copy'
import { landingCopy } from '@/lib/contents/site-copy'
import { getCachedSessionVisibilityBucket } from '@/lib/server/cache/session-visibility'
import {
  getCalendarSessions,
  getSessionArchive,
} from '@/lib/server/queries/public/sessions'
import { nextSession } from '@/lib/site/next-session'
import { latestSessions } from '@/lib/site/session-log'
import { localeHref } from '@/lib/site/routes'
import NextSession from './next-session'

const LATEST_COUNT = 6

/** 다음 세션 하나와, 이미 끝난 공개 세션 중 가장 최근 여섯 개. */
export async function LatestLogList({ lang }: { lang: Locale }) {
  const visibilityBucket = await getCachedSessionVisibilityBucket()
  const [archive, scheduled] = await Promise.all([
    getSessionArchive(visibilityBucket),
    getCalendarSessions(),
  ])
  const sessions = latestSessions(archive, LATEST_COUNT)
  const copy = sessionArchiveCopy[lang]
  const { log, join } = landingCopy[lang]

  return (
    <>
      <NextSession
        session={nextSession(scheduled, visibilityBucket)}
        lang={lang}
      />
      {sessions.length === 0 ? (
        // 아카이브의 빈 상태 본문은 "이 기수"를 기준으로 쓰여 있어 홈에는 맞지 않는다.
        <EmptyState
          title={copy.emptyTitle}
          body={log.emptyBody}
          action={
            <Link href={localeHref(lang, '/calendar')} className="home-more">
              {join.calendar}
            </Link>
          }
        />
      ) : (
        <>
          <h3 className="log-subtitle">{log.past}</h3>
          <ol className="log-rows">
            {sessions.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                lang={lang}
                titleLevel={4}
                tbaLabel={copy.tba}
              />
            ))}
          </ol>
        </>
      )}
    </>
  )
}

function LatestLogSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="archive-skeleton">
      <span className="skeleton-bar h-32 w-full rounded-3xl" />
      {Array.from({ length: LATEST_COUNT }, (_, index) => (
        <span key={index} className="skeleton-bar h-20 w-full" />
      ))}
    </div>
  )
}

export default function LatestLog({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].log

  return (
    <section
      aria-labelledby="latest-log-title"
      data-scene="log"
      className="home-section"
    >
      <div className="home-section-head home-head-row">
        <div className="grid gap-3">
          <SectionTag>{copy.tag}</SectionTag>
          <h2 id="latest-log-title" className="home-section-title">
            {copy.title}
          </h2>
        </div>
        <Link
          href={localeHref(lang, '/session')}
          transitionTypes={['nav-forward']}
          className="home-more"
        >
          {copy.link}
          <ArrowRightIcon aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <RevealSuspense fallback={<LatestLogSkeleton label={copy.loading} />}>
        <LatestLogList lang={lang} />
      </RevealSuspense>
    </section>
  )
}
