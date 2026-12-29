/**
 * 응답 뒤에 실패한 일은 화면에 드러나지 않고 로그에만 남는다. e2e가 끝나면 Worker의 로그를 읽어 예상하지 못한 오류가
 * 있으면 실패시킨다. 테스트가 일부러 일으키는 오류는 여기에 이유와 함께 적는다.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { E2E_STATE_DIR } from './worker-env'

export const WORKER_LOG = path.join(E2E_STATE_DIR, 'worker.log')

const ALLOWED = [
  // 로컬 workerd에는 Workers Cache가 없다. 저장소는 R2만으로 동작한다.
  /^\{"message":"Workers Response Store [^"]*","(reason":"ctx\.cache is absent"|error":"Workers Response Store cache purge is unavailable")\}$/,
]

/** logger의 `[scope] …`, vinext와 런타임의 오류. 스택 줄은 첫 줄과 함께 세지 않는다. */
const ERROR = /^\[[\w.-]+\] |\b\w*Error\b|"error":|\bfailed\b/

export default async function failOnUnexpectedErrors() {
  const log = (await readFile(WORKER_LOG, 'utf8')).replace(
    /\u001b\[[0-9;]*m/g,
    ''
  )
  const unexpected = log
    .split('\n')
    .filter((line) => !/^\s+at /.test(line) && ERROR.test(line))
    .filter((line) => !ALLOWED.some((pattern) => pattern.test(line.trim())))
  if (unexpected.length > 0) {
    throw new Error(
      `Worker가 예상하지 못한 오류를 남겼습니다(${WORKER_LOG}):\n${unexpected.join('\n')}`
    )
  }
}
