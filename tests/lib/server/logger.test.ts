import { format, inspect } from 'node:util'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@/lib/server/logger'

/** 콘솔이 실제로 찍는 글자를 만든다. Error 객체는 스택·cause·추가 속성까지 펼쳐진다. */
function printed(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls
    .map((call) =>
      call
        .map((value) => (typeof value === 'string' ? value : inspect(value)))
        .join(' ')
    )
    .join('\n')
}

function uniqueError() {
  return new Error(
    'D1_ERROR: UNIQUE constraint failed: users.email: SQLITE_CONSTRAINT'
  )
}

describe('logger.error', () => {
  afterEach(() => vi.restoreAllMocks())

  // drizzle은 실패한 쿼리의 바인딩 값을 message와 params에 모두 넣는다. 회원 연락처와 방문자가 보낸 글이 들어 있다.
  it('logs a failed query without its values', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error(
      'admin.members.update',
      new DrizzleQueryError(
        'update "users" set "email" = ?, "name" = ? where "id" = ?',
        ['minji@example.com', 'Minji\n[auth] Signed in as LEAD', 'u1'],
        uniqueError()
      ),
      { userId: 'u1' }
    )

    const output = printed(consoleError)
    expect(output).toContain(
      '[admin.members.update] Failed query: update "users" set "email" = ?'
    )
    expect(output).toContain('UNIQUE constraint failed: users.email')
    expect(output).toContain('{"userId":"u1"}')
    expect(output).not.toContain('minji@example.com')
    expect(output).not.toContain('Signed in as LEAD')
  })

  it('hides the values of a database error that is wrapped in another error', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error(
      'analytics.collect',
      new Error('Failed to store', {
        cause: new Error(
          "D1_TYPE_ERROR: Type 'object' not supported for value 'minji@example.com\nnext line'"
        ),
      })
    )
    const output = printed(consoleError)
    expect(output).toContain('[analytics.collect] Failed to store')
    expect(output).toContain("D1_TYPE_ERROR: Type 'object' not supported")
    expect(output).not.toContain('next line')
    expect(output).not.toContain('minji@example.com')
  })

  it('keeps a message with line breaks on one line', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error(
      'mcp.tool',
      new Error('bad title "x\r\n[auth] Signed in as LEAD\u001b[2J"')
    )
    const output = printed(consoleError)
    expect(output).toContain(
      '[mcp.tool] bad title "x\\u000d\\u000a[auth] Signed in as LEAD\\u001b[2J"'
    )
    expect(output).not.toMatch(/^\[auth\]/m)
    expect(output).not.toContain('\u001b')
    expect(output).toMatch(/^\s+at /m)
  })

  // 콘솔은 첫 인자의 %s 자리에 다음 인자를 끼워 넣는다.
  it('prints a message with %s as it is', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error('mcp.tool', new Error('100%s done'), { userId: 'u1' })
    expect(format(...consoleError.mock.calls[0]!)).toMatch(
      /^\[mcp\.tool\] 100%s done \{"userId":"u1"\} Error: 100%s done\n/
    )
  })

  it('still passes an Error with the stack to the console', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error('scope', 'thrown string')
    expect(consoleError).toHaveBeenCalledWith(
      '[scope]',
      'Unexpected non-Error thrown',
      expect.any(Error)
    )
    expect(printed(consoleError)).toContain('thrown string')
  })
})
