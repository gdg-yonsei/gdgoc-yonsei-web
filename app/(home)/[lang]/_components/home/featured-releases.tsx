import Link from 'next/link'
import ArrowRightIcon from '@heroicons/react/24/outline/ArrowRightIcon'
import type { Locale } from '@/lib/i18n'
import EmptyState from '@/app/components/site/empty-state'
import ExternalLink from '@/app/components/site/external-link'
import ProjectCard from '@/app/components/site/project-grid/project-card'
import RevealSuspense from '@/app/components/site/reveal-suspense'
import SectionTag from '@/app/components/site/section-tag'
import { projectArchiveCopy } from '@/lib/contents/archive-copy'
import { landingCopy } from '@/lib/contents/site-copy'
import { getProjectShowcase } from '@/lib/server/queries/public/projects'
import { CHANNELS } from '@/lib/site/channels'
import { isPlaceholderImage } from '@/lib/site/images'
import { sortShowcase } from '@/lib/site/project-showcase'
import { localeHref } from '@/lib/site/routes'

/** 프로젝트 세 개. 실제 이미지가 있는 가장 최근 프로젝트를 크게 앞세우고, 나머지는 최신순이다. */
export async function FeaturedReleasesList({ lang }: { lang: Locale }) {
  const newest = sortShowcase(await getProjectShowcase())
  const copy = projectArchiveCopy[lang]
  const featured =
    newest.find((project) => !isPlaceholderImage(project.mainImage)) ??
    newest[0]

  if (!featured) {
    const { releases, join } = landingCopy[lang]
    return (
      <EmptyState
        title={copy.emptyTitle}
        body={releases.emptyBody}
        action={
          <ExternalLink href={CHANNELS.instagram} className="home-more">
            {join.instagram}
          </ExternalLink>
        }
      />
    )
  }

  const projects = [
    featured,
    ...newest.filter((project) => project !== featured),
  ].slice(0, 3)

  return (
    <ul className="release-grid">
      {projects.map((project, index) => (
        <ProjectCard
          key={project.id}
          project={project}
          lang={lang}
          copy={copy}
          titleLevel={3}
          featured={index === 0}
        />
      ))}
    </ul>
  )
}

function ReleasesSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="archive-skeleton">
      <span className="skeleton-bar aspect-[16/7] w-full rounded-3xl" />
      <span className="skeleton-bar h-64 w-full rounded-3xl" />
    </div>
  )
}

export default function FeaturedReleases({ lang }: { lang: Locale }) {
  const copy = landingCopy[lang].releases

  return (
    <section
      aria-labelledby="releases-title"
      data-scene="releases"
      className="home-section"
    >
      <div className="home-section-head home-head-row">
        <div className="grid gap-3">
          <SectionTag>{copy.tag}</SectionTag>
          <h2 id="releases-title" className="home-section-title">
            {copy.title}
          </h2>
        </div>
        <Link
          href={localeHref(lang, '/project')}
          transitionTypes={['nav-forward']}
          className="home-more"
        >
          {copy.link}
          <ArrowRightIcon aria-hidden="true" className="size-4" />
        </Link>
      </div>
      <RevealSuspense fallback={<ReleasesSkeleton label={copy.loading} />}>
        <FeaturedReleasesList lang={lang} />
      </RevealSuspense>
    </section>
  )
}
