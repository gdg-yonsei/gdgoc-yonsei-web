/** MDX·JS 표현식을 실행하지 않고 rehype-sanitize로 위험한 HTML을 제거한다.
 * 공개 화면, 관리자 상세, 편집기 미리보기가 모두 이 컴포넌트로 본문을 그린다. */
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import { isSiteImageUrl } from '@/lib/image-url'
import { defuseEmphasisFlood } from '@/lib/validations/markdown'

const LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const

function shiftedHeadings(offset: number): Components {
  return Object.fromEntries(
    LEVELS.map((tag, index) => {
      const Shifted = LEVELS[Math.min(index + offset, LEVELS.length - 1)]!
      return [
        tag,
        ({
          node,
          ...props
        }: React.ComponentProps<typeof tag> & {
          node?: unknown
        }) => {
          // react-markdown이 넘기는 hast `node`는 DOM 속성이 아니므로 버린다.
          void node
          return <Shifted {...props} />
        },
      ]
    })
  )
}

// 본문 이미지는 사이트 이미지 호스트나 사이트 내부 경로만 그린다. 그 밖의 주소는 대체 텍스트만 보인다.
// 글쓴이가 고른 외부 호스트로 읽는 사람의 브라우저가 요청을 보내면 IP와 방문 시각이 그 호스트에 남는다.
function SiteImage({
  node,
  src,
  alt,
  ...props
}: React.ComponentProps<'img'> & { node?: unknown }) {
  void node
  if (typeof src !== 'string' || !isSiteImageUrl(src)) {
    return alt ? <span>{alt}</span> : null
  }
  // 본문 이미지는 크기를 알 수 없어 next/image 대신 일반 img를 쓴다.
  // eslint-disable-next-line @next/next/no-img-element
  return <img {...props} src={src} alt={alt ?? ''} />
}

/** 본문이 h1으로 시작해도 페이지 제목과 겹치지 않도록 headingOffset으로 낮춘다(h6에서 멈춤). */
export default function SafeMDX({
  source,
  headingOffset = 0,
}: {
  source: string | null
  headingOffset?: number
}) {
  if (!source) {
    return <></>
  }
  return (
    <ReactMarkdown
      skipHtml
      rehypePlugins={[rehypeSanitize]}
      components={{
        ...(headingOffset > 0 ? shiftedHeadings(headingOffset) : {}),
        img: SiteImage,
      }}
    >
      {defuseEmphasisFlood(source)}
    </ReactMarkdown>
  )
}
