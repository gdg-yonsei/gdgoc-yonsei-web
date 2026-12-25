/**
 * 키 순서를 맞춘 JSON. 같은 입력이면 키를 다른 순서로 보내도 저장된 글자가 같다. MCP의 확인 요청은 이 글자로 같은 요청을
 * 찾으므로, 데이터를 옮기는 스크립트(scripts/migrate)도 이 함수로 쓴다.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : item
  )
}
