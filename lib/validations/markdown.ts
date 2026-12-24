// 마크다운 본문의 강조 기호(`*`, `_`) 폭주를 막는다. 파서(micromark)는 닫는 기호마다 짝을 찾아 그 문단의
// 처음까지 되짚으므로, 기호만 가득한 문단 하나의 파싱 시간이 기호 수의 제곱으로 늘어난다.
// 10만 자 본문 하나가 렌더링할 때마다 서버 스레드(미리보기에서는 브라우저 탭)를 십여 초 세운다.

/** 빈 줄로 나뉜 한 덩어리에 허용하는 강조 기호 묶음 수. 이 정도의 파싱은 수십 ms다. */
export const MAX_EMPHASIS_RUNS_PER_BLOCK = 2_000

// 문단은 빈 줄을 넘지 못하므로, 빈 줄로 나눈 덩어리의 기호 수가 한 문단의 기호 수보다 작을 수 없다.
const BLOCK_BREAK = /(\n[ \t\r]*\n)/
const EMPHASIS_RUN = /\*+|_+/g
// 백슬래시와 다음 글자를 한 쌍으로 읽는다. 이미 이스케이프된 기호에 백슬래시를 더 붙이면 기호가 다시 살아난다.
const ESCAPE_OR_MARKER = /\\[\s\S]|[*_]/g

function isFlooded(block: string): boolean {
  return (block.match(EMPHASIS_RUN)?.length ?? 0) > MAX_EMPHASIS_RUNS_PER_BLOCK
}

/** 강조 기호가 한 덩어리에 상한보다 많은 본문인지. 저장할 때 거절하는 데 쓴다. */
export function hasEmphasisFlood(markdown: string): boolean {
  return markdown.split(BLOCK_BREAK).some(isFlooded)
}

/**
 * 폭주한 덩어리의 강조 기호만 이스케이프해 글자 그대로 보이게 한다. 나머지 본문의 서식은 그대로다.
 * 검증이 생기기 전에 저장된 본문도 렌더링할 때 이 함수를 거친다.
 */
export function defuseEmphasisFlood(markdown: string): string {
  return markdown
    .split(BLOCK_BREAK)
    .map((block) =>
      isFlooded(block)
        ? block.replace(ESCAPE_OR_MARKER, (match) =>
            match.startsWith('\\') ? match : `\\${match}`
          )
        : block
    )
    .join('')
}

export const EMPHASIS_FLOOD_MESSAGE =
  'has too many emphasis markers (* or _) in one paragraph'
