// 서버 로그는 [scope] message {metadata} 형식이다. metadata에 비밀값·개인정보를 넣지 않는다.
// 오류의 글자는 외부 입력일 수 있다. 줄바꿈·제어 문자는 이스케이프하고, DB 오류에서는 바인딩 값을 빼고 남긴다.
import 'server-only'

import { DrizzleQueryError } from 'drizzle-orm/errors'

type LogMetadata = Record<string, unknown> | undefined

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g
const MAX_MESSAGE_LENGTH = 2_000
const MAX_CAUSE_DEPTH = 5

/** 로그 줄을 위조하거나 터미널을 조작하지 못하게 제어 문자를 `\u000a` 꼴로 바꾼다. */
function oneLine(text: string): string {
  return text
    .slice(0, MAX_MESSAGE_LENGTH)
    .replace(
      CONTROL_CHARACTERS,
      (character) =>
        `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
    )
}

/** `throw`된 값이 Error가 아닐 때(문자열 등)도 스택과 메시지를 남길 수 있게 감싼다. */
function toError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error('Unexpected non-Error thrown', { cause: error })
}

/**
 * 로그에 남길 한 줄. drizzle의 쿼리 오류는 message와 `params`에, Postgres 오류는 message와 `detail`에
 * 바인딩 값(회원 연락처, 방문자가 보낸 글)이 들어 있다. SQL 문장과 오류 코드·제약 이름만 남긴다.
 */
function describe(error: Error): string {
  if (error instanceof DrizzleQueryError) {
    return oneLine(`Failed query: ${error.query}`)
  }
  const database = error as Error & Record<string, unknown>
  if (
    typeof database.severity === 'string' &&
    typeof database.code === 'string'
  ) {
    return oneLine(
      `Database error ${JSON.stringify({
        code: database.code,
        constraint: database.constraint_name,
        table: database.table_name,
        column: database.column_name,
        routine: database.routine,
      })}`
    )
  }
  return oneLine(error.message)
}

// 콘솔은 Error의 스택, cause, 추가 속성(`params`, `detail`)을 모두 찍는다. 정리한 글자와 스택만 가진 사본을 넘긴다.
function printable(error: Error, depth = 0): Error {
  const message = describe(error)
  const frames = (error.stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .map(oneLine)
  const copy = new Error(message)
  copy.name = error.name
  copy.stack = [`${oneLine(error.name)}: ${message}`, ...frames].join('\n')
  if (error.cause instanceof Error) {
    if (depth < MAX_CAUSE_DEPTH) copy.cause = printable(error.cause, depth + 1)
  } else if (typeof error.cause === 'string') {
    copy.cause = oneLine(error.cause)
  }
  return copy
}

function formatMetadata(metadata: LogMetadata): string {
  return metadata ? ` ${JSON.stringify(metadata)}` : ''
}

export const logger = {
  info(scope: string, message: string, metadata?: LogMetadata) {
    console.info(`[${scope}] ${oneLine(message)}${formatMetadata(metadata)}`)
  },
  warn(scope: string, message: string, metadata?: LogMetadata) {
    console.warn(`[${scope}] ${oneLine(message)}${formatMetadata(metadata)}`)
  },
  error(scope: string, error: unknown, metadata?: LogMetadata) {
    const normalizedError = printable(toError(error))

    console.error(
      `[${scope}] ${normalizedError.message}${formatMetadata(metadata)}`,
      normalizedError
    )
  },
}
