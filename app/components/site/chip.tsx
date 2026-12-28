import type { ReactNode } from 'react'
import type { Hue } from '@/lib/site/labels'

/** `outline`은 색에 뜻이 없는 칩이다. 분류 칩 옆의 파트처럼 색이 겹쳐 읽히면 안 되는 곳에 쓴다. */
export default function Chip({
  hue = 'neutral',
  children,
}: {
  hue?: Hue | 'outline'
  children: ReactNode
}) {
  return (
    <span className="site-chip" data-hue={hue}>
      {children}
    </span>
  )
}
