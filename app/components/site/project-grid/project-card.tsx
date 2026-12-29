import Link from 'next/link'
import { ViewTransition } from 'react'
import type { Locale } from '@/lib/i18n'
import BracketPoster from '@/app/components/site/bracket-poster'
import Chip from '@/app/components/site/chip'
import SiteImage from '@/app/components/site-image'
import ExternalLink from '@/app/components/site/external-link'
import type { ProjectArchiveCopy } from '@/lib/contents/archive-copy'
import { joinFacetValues } from '@/lib/site/filter-state'
import { fillTemplate } from '@/lib/format/text'
import { isPlaceholderImage } from '@/lib/site/images'
import {
  contributorName,
  projectLinkValues,
  projectSearchText,
  projectSummary,
  projectTitle,
  type ShowcaseProject,
} from '@/lib/site/project-showcase'
import { projectPath, localeHref } from '@/lib/site/routes'

/** `auto`는 실제 카드 폭을 쓴다. 홈의 두 칸 줄은 아카이브 카드보다 넓다. 모르는 브라우저는 뒤의 값을 쓴다. */
const COVER_SIZES =
  'auto, (min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw'

const FEATURED_SIZES =
  '(min-width: 1024px) 740px, (min-width: 640px) 50vw, 100vw'

/** 카드에 이름을 적는 팀원 수. 나머지는 인원만 적는다. */
const NAMED_CONTRIBUTORS = 2

/** 이보다 긴 이름은 기본 표지에서 작게 적어, 단어 중간에서 끊기거나 잘리지 않게 한다. */
const LONG_TITLE = 16

/** 제목 링크가 카드 전체를 덮고, 데모·소스 링크는 위에 둬 링크 중첩을 피한다.
 * 허브의 제목은 h2, 상세 추천은 h3이며 data-*는 FilterBar가 읽는다. */
export default function ProjectCard({
  project,
  lang,
  copy,
  titleLevel,
  featured = false,
}: {
  project: ShowcaseProject
  lang: Locale
  copy: ProjectArchiveCopy
  titleLevel: 2 | 3
  featured?: boolean
}) {
  const Title = titleLevel === 2 ? 'h2' : 'h3'
  const title = projectTitle(project, lang)
  const names = project.contributors
    .slice(0, NAMED_CONTRIBUTORS)
    .map((contributor) => contributorName(contributor, lang))
    .join(', ')
  const unnamedCount = project.contributors.length - NAMED_CONTRIBUTORS

  return (
    <li
      className="release-item"
      data-featured={featured ? '' : undefined}
      data-filter-item=""
      data-search={projectSearchText(project)}
      data-f-generation={project.generationName}
      data-f-tag={joinFacetValues(project.tags)}
      data-f-links={joinFacetValues(projectLinkValues(project))}
    >
      <article className="release-card">
        <div className="release-cover">
          <ViewTransition
            name={`project-cover-${project.id}`}
            share="auto"
            default="none"
          >
            {isPlaceholderImage(project.mainImage) ? (
              <span aria-hidden="true" className="release-cover-art">
                <BracketPoster side="left" />
                <span
                  className="release-cover-title"
                  data-long={title.length > LONG_TITLE ? '' : undefined}
                >
                  {title}
                </span>
                <BracketPoster side="right" />
              </span>
            ) : (
              <SiteImage
                src={project.mainImage}
                alt=""
                fill
                sizes={featured ? FEATURED_SIZES : COVER_SIZES}
              />
            )}
          </ViewTransition>
        </div>
        <div className="release-body">
          <p className="release-generation">
            {fillTemplate(copy.cardGeneration, {
              generation: project.generationName,
            })}
          </p>
          <Title className="release-title">
            <Link
              href={localeHref(
                lang,
                projectPath(project.generationName, project.id)
              )}
              className="stretched-link"
              transitionTypes={['nav-forward']}
            >
              {title}
            </Link>
          </Title>
          <p className="release-summary">{projectSummary(project, lang)}</p>
          {project.tags.length > 0 && (
            <ul aria-label={copy.stack} className="release-tags">
              {project.tags.map((tag) => (
                <li key={tag}>
                  <Chip>{tag}</Chip>
                </li>
              ))}
            </ul>
          )}
          <div className="release-foot">
            {names && (
              <p className="release-team">
                <span className="sr-only">{copy.team}: </span>
                {names}
                {unnamedCount > 0 &&
                  ` ${fillTemplate(copy.teamMore, { count: unnamedCount })}`}
              </p>
            )}
            {(project.demoUrl || project.repoUrl) && (
              <div className="release-links">
                {project.demoUrl && (
                  <ExternalLink
                    href={project.demoUrl}
                    aria-label={`${copy.demo}: ${title}`}
                    className="release-link"
                  >
                    {copy.demo}
                  </ExternalLink>
                )}
                {project.repoUrl && (
                  <ExternalLink
                    href={project.repoUrl}
                    aria-label={`${copy.source}: ${title}`}
                    className="release-link"
                  >
                    {copy.source}
                  </ExternalLink>
                )}
              </div>
            )}
          </div>
        </div>
      </article>
    </li>
  )
}
