import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import Join from '@/app/(home)/[lang]/_components/home/join'

describe('Join', () => {
  it('sets each word of the title apart for the closing pop', () => {
    render(<Join lang="ko" />)
    const title = screen.getByRole('heading', { level: 2 })

    expect(
      [...title.querySelectorAll('.join-word')].map((word) => word.textContent)
    ).toEqual(['함께', '만들어요'])
    expect(title).toHaveAccessibleName('함께 만들어요')
  })

  it('answers who, how, when and how much time before the buttons', () => {
    render(<Join lang="ko" />)

    expect(
      screen
        .getAllByRole('term')
        .map((term) => [term.textContent, term.nextElementSibling?.textContent])
    ).toEqual([
      ['대상', '연세대학교 학생'],
      ['경험', '관련 경험이 있는 학생을 위주로 선발해요'],
      ['선발 절차', '1차 서류 평가, 2차 면접 평가'],
      [
        '모집 시기',
        '매년 여름방학에 모집해요. 일정은 인스타그램에 가장 먼저 공지해요',
      ],
      ['활동', '매주 화요일 19:00 T19 2시간(필수), 파트별 활동 매주 2시간'],
      [
        '활동 시간',
        '일주일에 최소 4시간이에요. 활동마다 개인 준비 시간이 더 필요해서 8시간 이상을 권장해요',
      ],
    ])
  })

  it('gives partners an address they can read and click', () => {
    render(<Join lang="en" />)

    expect(screen.getByText(/Want to give a talk, sponsor us/)).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'gdsc.yonsei.univ@gmail.com' })
    ).toHaveAttribute('data-analytics', 'join_email')
  })

  it('sends people to Instagram first, then LinkedIn, the calendar and mail', () => {
    render(<Join lang="en" />)

    expect(
      screen.getByRole('heading', { level: 2, name: 'Build with us' })
    ).toBeInTheDocument()
    expect(
      screen.getByText('Join one of six parts, and learn and build with us.')
    ).toBeInTheDocument()
    expect(
      screen
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')])
    ).toEqual([
      ['Follow on Instagram', 'https://www.instagram.com/gdg.yonseiuniv/'],
      ['LinkedIn', 'https://www.linkedin.com/company/gdsc-yonsei/'],
      ['See the calendar', '/en/calendar'],
      ['gdsc.yonsei.univ@gmail.com', 'mailto:gdsc.yonsei.univ@gmail.com'],
    ])
  })
})
