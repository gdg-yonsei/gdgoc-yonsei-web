import type { SyntheticEvent } from 'react'

/** 화면 가운데까지 시작된 마지막 랜딩 섹션의 제목 id. 히어로와 장면이 없는 페이지에서는 빈 문자열이다.
 * 페이지를 옮긴 뒤에도 이전 페이지가 숨은 채 DOM에 남으므로, 높이가 없는 섹션은 건너뛴다. */
function currentSectionHash(): string {
  const section = [
    ...document.querySelectorAll<HTMLElement>(
      'main section[data-scene][aria-labelledby]'
    ),
  ].findLast((candidate) => {
    const { top, height } = candidate.getBoundingClientRect()
    return height > 0 && top <= innerHeight / 2
  })
  if (!section || section.dataset.scene === 'hero') return ''
  return `#${encodeURIComponent(section.getAttribute('aria-labelledby') ?? '')}`
}

// 언어 전환 직전 현재 쿼리와 읽던 섹션을 옮겨, 다른 언어에서도 필터와 위치를 유지한다.
export function carryQueryString(event: SyntheticEvent<HTMLElement>) {
  const { target } = event
  if (!(target instanceof Element)) return
  const link = target.closest('a[hreflang]')
  if (!(link instanceof HTMLAnchorElement)) return

  const url = new URL(link.getAttribute('href') ?? '/', window.location.origin)
  url.search = window.location.search
  url.hash = currentSectionHash()
  link.setAttribute('href', `${url.pathname}${url.search}${url.hash}`)
}
