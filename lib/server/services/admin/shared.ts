import 'server-only'

// null·undefined 입력은 빈 문자열로 정리한다.
export function stripHtmlCharacters(value: string | null | undefined) {
  return value ? value.replaceAll('<', '').replaceAll('>', '') : ''
}
