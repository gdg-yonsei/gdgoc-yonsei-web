import { createDraggable, spring, stagger } from 'animejs'
import { fieldShape, nearestCell } from '@/lib/motion/field'
import { SPRINGS } from '@/lib/motion/springs'
import { CAPSULE_HEX } from '@/lib/site/brand'
import { arrival } from '../arrival'
import { createDotField } from '../dot-field'
import type { Scene } from '../scene'
import { scrub } from '../scrub'
import { sceneTimeline } from '../timeline'

const DOT_COLOURS = Object.values(CAPSULE_HEX)

/** 대략 52px마다 점 하나, 최대 220개. */
const DOT_SPACING = 52
const DOT_CAP = 220

const join: Scene = ({ root, scope, matches }) => {
  const inner = root.querySelector<HTMLElement>('.join-inner')
  const mark = root.querySelector<HTMLElement>('.join-mark')
  const [left, right] = root.querySelectorAll<HTMLElement>('.join-bracket')
  if (!inner || !mark || !left || !right) return

  const closing = sceneTimeline({
    defaults: { duration: 1000, ease: 'out(3)' },
    autoplay: false,
  })
    .add(
      left,
      {
        x: ['-38vw', 0],
        rotate: [-16, 0],
        scale: [0.8, 1],
        opacity: [0.35, 1],
      },
      0
    )
    .add(
      right,
      { x: ['38vw', 0], rotate: [16, 0], scale: [0.8, 1], opacity: [0.35, 1] },
      0
    )
    .add(
      root.querySelectorAll('.join-word'),
      {
        // 더 아래에서 올라오면 제목이 아래 안내문에 닿는다.
        y: ['15%', '0%'],
        scale: [0.9, 1],
        duration: 400,
        ease: 'out(4)',
        delay: stagger(80),
      },
      600
    )
  // 구역이 화면보다 길 수 있어 구역이 아니라 제목 줄을 기준으로 닫는다. 링크로 도착해도 이미 닫혀 있다.
  scrub(closing, {
    target: mark,
    enter: 'bottom top',
    leave: 'center center',
    // anime.js 4.5의 sync: 0.4와 같은 따라잡기 시간(5.0 환산식).
    sync: 0.48,
  })

  const [columns, rows] = fieldShape(
    root.offsetWidth,
    root.offsetHeight,
    DOT_SPACING,
    DOT_CAP
  )
  const field = createDotField(root, {
    columns,
    rows,
    colours: DOT_COLOURS,
    className: 'join-field',
  })
  const waveFrom = (point: { x: number; y: number }) =>
    field.wave(nearestCell(point, root.getBoundingClientRect(), columns, rows))

  arrival(mark, 'center center', () => field.wave('center'))

  const onTap = (event: PointerEvent) => {
    const target = event.target as Element | null
    if (target?.closest('a, button, .bracket-poster')) return
    waveFrom({ x: event.clientX, y: event.clientY })
  }
  root.addEventListener('pointerdown', onTap)

  // 처음 포인터가 닿을 때 드래그를 붙여, 장면 준비 중 두 괄호의 무대를 측정하지 않게 한다.

  const grips: Array<() => void> = []
  if (matches.fine) {
    scope.add('grip', (poster: HTMLElement) => {
      createDraggable(poster, {
        container: inner,
        // 스냅 지점은 하나뿐이라 어디서 놓든 제자리로 돌아간다.
        x: { snap: [0] },
        y: { snap: [0] },
        releaseEase: spring(SPRINGS.snap),
        onGrab: () => {
          const box = poster.getBoundingClientRect()
          waveFrom({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
        },
      })
    })
    for (const bracket of [left, right]) {
      const poster = bracket.querySelector<HTMLElement>('.bracket-poster')
      if (!poster) continue
      const grip = () => void scope.methods.grip?.(poster)
      poster.addEventListener('pointerenter', grip, { once: true })
      grips.push(() => poster.removeEventListener('pointerenter', grip))
    }
  }

  return () => {
    root.removeEventListener('pointerdown', onTap)
    grips.forEach((release) => release())
    field.remove()
  }
}

export default join
