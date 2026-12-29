import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import ProjectCard from '@/app/components/site/project-grid/project-card'
import { projectArchiveCopy } from '@/lib/contents/archive-copy'
import type { ShowcaseProject } from '@/lib/site/project-showcase'

const contributor = (id: string, nameEn: string, nameKo: string) => ({
  id,
  nameEn,
  nameKo,
  image: null,
  githubId: null,
})

const project: ShowcaseProject = {
  id: 'p1',
  name: 'Campus Compass',
  nameKo: null,
  description: 'Indoor navigation for Yonsei campus buildings.',
  descriptionKo: null,
  mainImage: '/project-default.png',
  repoUrl: 'https://github.com/gdg-yonsei/campus-compass',
  demoUrl: 'https://campus-compass.example.com',
  createdAt: new Date('2025-03-01T00:00:00.000Z'),
  updatedAt: new Date('2025-04-01T00:00:00.000Z'),
  generationName: '25-26',
  generationStartDate: '2025-03-01',
  tags: ['Firebase', 'Flutter'],
  contributors: [
    contributor('u1', 'Kim Minji', '김민지'),
    contributor('u2', 'Lee Jun', '이준'),
    contributor('u3', 'Park Sora', '박소라'),
    contributor('u4', 'Choi Dan', '최단'),
    contributor('u5', 'Jung Ha', '정하'),
  ],
}

function renderCard(
  lang: 'en' | 'ko' = 'en',
  changes: Partial<ShowcaseProject> = {}
) {
  return render(
    <ul>
      <ProjectCard
        project={{ ...project, ...changes }}
        lang={lang}
        copy={projectArchiveCopy[lang]}
        titleLevel={2}
      />
    </ul>
  )
}

describe('ProjectCard', () => {
  it('uses one stretched title link and keeps external links separate', () => {
    const { container } = renderCard()
    const title = screen.getByRole('heading', {
      level: 2,
      name: 'Campus Compass',
    })

    expect(within(title).getByRole('link')).toHaveAttribute(
      'href',
      '/en/project/25-26/p1'
    )
    expect(
      screen.getByRole('link', { name: 'Live demo: Campus Compass' })
    ).toHaveAttribute('href', 'https://campus-compass.example.com')
    expect(
      screen.getByRole('link', { name: 'Source: Campus Compass' })
    ).toHaveAttribute('target', '_blank')
    expect(container.querySelectorAll('a a')).toHaveLength(0)
  })

  it('lists the stack and names two contributors, then counts the rest', () => {
    const { container } = renderCard()

    expect(screen.getByRole('list', { name: 'Tech stack' })).toHaveTextContent(
      'FirebaseFlutter'
    )
    expect(container.querySelector('.release-team')).toHaveTextContent(
      /^Team: Kim Minji, Lee Jun \+3 more$/
    )
  })

  it('names a small team in full', () => {
    const { container } = renderCard('en', {
      contributors: project.contributors.slice(0, 2),
    })

    expect(container.querySelector('.release-team')).toHaveTextContent(
      /^Team: Kim Minji, Lee Jun$/
    )
  })

  it('sets a long name smaller on the fallback cover', () => {
    const { container, unmount } = renderCard()
    expect(container.querySelector('.release-cover-title')).not.toHaveAttribute(
      'data-long'
    )
    unmount()

    const { container: long } = renderCard('en', {
      name: 'Accessible Internationalization Workbench',
    })
    expect(long.querySelector('.release-cover-title')).toHaveAttribute(
      'data-long'
    )
  })

  it('says what the bare generation name means', () => {
    renderCard()
    expect(screen.getByText('25-26 cohort')).toBeInTheDocument()
    renderCard('ko')
    expect(screen.getByText('25-26 기수')).toBeInTheDocument()
  })

  it('sets the title between the brackets when there is no cover image', () => {
    const { container, unmount } = renderCard()
    const art = container.querySelector('.release-cover-art')

    expect(art).toHaveTextContent('Campus Compass')
    expect(art).toHaveAttribute('aria-hidden', 'true')
    unmount()

    const { container: withPhoto } = renderCard('en', {
      mainImage: 'https://image.gdgyonsei.moveto.kr/projects/p1.webp',
    })
    expect(withPhoto.querySelector('.release-cover-art')).toBeNull()
  })

  it('writes the facets the filter island reads', () => {
    renderCard()
    const item = screen
      .getByRole('heading', { name: 'Campus Compass' })
      .closest('li[data-filter-item]')

    expect(item).toHaveAttribute('data-f-generation', '25-26')
    expect(item).toHaveAttribute('data-f-tag', 'Firebase|Flutter')
    expect(item).toHaveAttribute('data-f-links', 'demo|source')
    expect(item?.getAttribute('data-search')).toContain('campus compass')
  })

  it('falls back to English text on Korean pages', () => {
    const { container } = renderCard('ko')

    expect(
      screen.getByRole('heading', { level: 2, name: 'Campus Compass' })
    ).toBeInTheDocument()
    expect(container.querySelector('.release-team')).toHaveTextContent(
      /^팀: 김민지, 이준 외 3명$/
    )
  })
})
