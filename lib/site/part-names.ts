const words = (name: string) =>
  name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => /\D/.test(word))

/** 파트 이름은 기수마다 자유롭게 적으므로 대소문자·순서·구분자·조 번호가 달라도 같은 파트로 본다("UI/UX", "UX/UI", "ML/AI 1"). */
export function matchingPartNames(
  titles: readonly string[],
  stored: Iterable<string | null>
): string[] {
  const spellings = titles
    .map(words)
    .flatMap((parts) => [parts.join(''), parts.toReversed().join('')])

  return [...new Set(stored)].filter(
    (name): name is string =>
      name !== null && spellings.includes(words(name).join(''))
  )
}
