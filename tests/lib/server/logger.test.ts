import { inspect } from 'node:util'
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

function postgresError() {
  return Object.assign(
    new Error(
      'duplicate key value violates unique constraint "users_email_unique"'
    ),
    {
      name: 'PostgresError',
      severity: 'ERROR',
      code: '23505',
      detail: 'Key (email)=(minji@example.com) already exists.',
      constraint_name: 'users_email_unique',
      table_name: 'users',
      routine: '_bt_check_unique',
    }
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
        'update "users" set "email" = $1, "name" = $2 where "id" = $3',
        ['minji@example.com', 'Minji\n[auth] Signed in as LEAD', 'u1'],
        postgresError()
      ),
      { userId: 'u1' }
    )

    const output = printed(consoleError)
    expect(output).toContain(
      '[admin.members.update] Failed query: update "users" set "email" = $1'
    )
    expect(output).toContain('23505')
    expect(output).toContain('users_email_unique')
    expect(output).toContain('{"userId":"u1"}')
    expect(output).not.toContain('minji@example.com')
    expect(output).not.toContain('Signed in as LEAD')
  })

  it('hides the values of a database error that is wrapped in another error', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error(
      'analytics.collect',
      new Error('Failed to store', { cause: postgresError() })
    )
    const output = printed(consoleError)
    expect(output).toContain('[analytics.collect] Failed to store')
    expect(output).toContain('23505')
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

  it('still passes an Error with the stack to the console', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    logger.error('scope', 'thrown string')
    expect(consoleError).toHaveBeenCalledWith(
      '[scope] Unexpected non-Error thrown',
      expect.any(Error)
    )
    expect(printed(consoleError)).toContain('thrown string')
  })
})
