import { beforeEach, describe, expect, it, vi } from 'vitest'

const { insertValues, insert, findClient, deleteWhere, dbDelete, after } =
  vi.hoisted(() => {
    const insertValues = vi.fn()
    const deleteWhere = vi.fn(async () => undefined)
    return {
      insertValues,
      insert: vi.fn(() => ({ values: insertValues })),
      findClient: vi.fn(),
      deleteWhere,
      dbDelete: vi.fn(() => ({ where: deleteWhere })),
      after: vi.fn(),
    }
  })
vi.mock('next/server', () => ({ after }))
vi.mock('@/db', () => ({
  db: {
    insert,
    delete: dbDelete,
    query: { oauthClient: { findFirst: findClient } },
  },
}))

import { pruneAuditLog, sanitizeAuditInput, withAudit } from '@/lib/mcp/audit'
import type { Actor } from '@/lib/server/services/admin/types'

const actor: Actor = {
  userId: 'u1',
  role: 'LEAD',
  scopes: ['gyms:read', 'gyms:write'],
  via: 'mcp',
  clientId: 'c1',
}

describe('withAudit', () => {
  beforeEach(() => {
    insert.mockClear()
    insertValues.mockReset()
    insertValues.mockResolvedValue(undefined)
    findClient.mockReset()
    findClient.mockResolvedValue({ name: 'Claude' })
  })

  it('records the OAuth client name', async () => {
    await withAudit(actor, { tool: 'update_session' }, {}, async () => ({
      ok: true,
      data: null,
    }))
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ clientName: 'Claude' })
    )
  })

  // MCP는 도구를 실행하기 전에 스트림으로 답한다. 연결이 끊기면 Workers는 `after`에 맡긴 일만 끝까지 한다.
  it('keeps the call and its record alive when the client disconnects', async () => {
    after.mockClear()
    let finish = () => {}
    const call = withAudit(actor, { tool: 'delete_session' }, {}, async () => {
      await new Promise<void>((resolve) => (finish = resolve))
      return { ok: true, data: null }
    })
    expect(after).toHaveBeenCalledOnce()
    const [kept] = after.mock.lastCall as [Promise<unknown>]
    finish()
    await kept
    expect(insertValues).toHaveBeenCalledOnce()
    await call
  })

  it('records the target of a failed call from its input', async () => {
    await withAudit(
      actor,
      { tool: 'delete_session' },
      { sessionId: 's9' },
      async () => ({
        ok: false,
        code: 'FORBIDDEN',
        message: 'no',
      })
    )
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'error', targetId: 's9' })
    )
  })

  it('records a successful call with its target id', async () => {
    const result = await withAudit(
      actor,
      {
        tool: 'create_session',
        targetId: (data) => (data as { id: string }).id,
      },
      { name: 'x' },
      async () => ({ ok: true, data: { id: 's1' } })
    )
    expect(result).toEqual({ ok: true, data: { id: 's1' } })
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        role: 'LEAD',
        clientId: 'c1',
        tool: 'create_session',
        outcome: 'ok',
        errorCode: null,
        targetId: 's1',
        input: { name: 'x' },
      })
    )
  })

  it('records a failed call with its error code', async () => {
    await withAudit(
      actor,
      { tool: 'delete_session' },
      { sessionId: 's' },
      async () => ({
        ok: false,
        code: 'FORBIDDEN',
        message: 'no',
      })
    )
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: 'error',
        errorCode: 'FORBIDDEN',
        targetId: 's',
      })
    )
  })

  // jsonb는 짝 없는 서로게이트와 NUL을 거절한다. 그런 입력으로 변경은 하고 기록만 빠뜨릴 수 있었다.
  it('still writes a row when the database rejects the recorded input', async () => {
    insertValues.mockRejectedValueOnce(new Error('unsupported Unicode'))
    await withAudit(
      actor,
      { tool: 'update_member' },
      { memberId: 'm1', major: 'x' },
      async () => ({ ok: true, data: null })
    )
    expect(insertValues).toHaveBeenCalledTimes(2)
    expect(insertValues).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tool: 'update_member',
        outcome: 'ok',
        targetId: 'm1',
        input: { unrecorded: true },
      })
    )
  })

  it('bounds and cleans the target id taken from the input', async () => {
    await withAudit(
      actor,
      { tool: 'remove_session_participant' },
      { userId: `u\u0000${'x'.repeat(5_000)}` },
      async () => ({ ok: false, code: 'NOT_FOUND', message: 'no' })
    )
    const { targetId } = insertValues.mock.calls[0]![0] as { targetId: string }
    expect(targetId.startsWith('ux')).toBe(true)
    expect(targetId.length).toBeLessThanOrEqual(128)
  })

  it('returns the tool result even when the audit insert fails', async () => {
    insertValues.mockRejectedValue(new Error('db down'))
    await expect(
      withAudit(actor, { tool: 'update_session' }, {}, async () => ({
        ok: true,
        data: 1,
      }))
    ).resolves.toEqual({ ok: true, data: 1 })
  })
})

describe('sanitizeAuditInput', () => {
  it('redacts secret-like keys and truncates long strings', () => {
    const long = 'a'.repeat(3000)
    const sanitized = sanitizeAuditInput({
      uploadUrl: 'https://r2/x?X-Amz-Signature=abc',
      nested: { accessToken: 't', text: long },
      list: [{ password: 'p' }],
    }) as {
      nested: { accessToken: string; text: string }
      list: Array<{ password: string }>
    }
    expect(sanitized.nested.accessToken).toBe('[redacted]')
    expect(sanitized.list[0]?.password).toBe('[redacted]')
    expect(sanitized.nested.text.length).toBeLessThan(2100)
    expect(sanitized.nested.text.endsWith('…[truncated]')).toBe(true)
  })
})

describe('sanitizeAuditInput privacy', () => {
  it('drops query strings from URLs and redacts contact details', () => {
    expect(
      sanitizeAuditInput({
        url: 'https://example.com/a.png?X-Amz-Signature=abc&token=t#frag',
        email: 'x@x.com',
        telephone: '010',
        studentId: '2026',
        name: 'Kept',
      })
    ).toEqual({
      url: 'https://example.com/a.png',
      email: '[redacted]',
      telephone: '[redacted]',
      studentId: '[redacted]',
      name: 'Kept',
    })
  })
})

describe('pruneAuditLog', () => {
  it('deletes year-old rows at most once an hour', async () => {
    const start = Date.UTC(2099, 0, 1)
    dbDelete.mockClear()
    deleteWhere.mockClear()
    await pruneAuditLog(start)
    expect(deleteWhere).toHaveBeenCalledTimes(1)
    await pruneAuditLog(start + 10 * 60 * 1000)
    expect(dbDelete).toHaveBeenCalledTimes(1)
    await pruneAuditLog(start + 61 * 60 * 1000)
    expect(dbDelete).toHaveBeenCalledTimes(2)
  })
})

describe('sanitizeAuditInput embedded URLs', () => {
  it('strips query strings from URLs inside longer text', () => {
    expect(
      sanitizeAuditInput({
        description:
          'Slides: https://r2.example/a.pdf?X-Amz-Signature=secret&X-Amz-Credential=k, see (https://example.com/p?token=t#x).',
      })
    ).toEqual({
      description:
        'Slides: https://r2.example/a.pdf, see (https://example.com/p).',
    })
  })
})

describe('sanitizeAuditInput limits', () => {
  // 끝 문장부호를 찾는 정규식이 긴 URL 모양 문자열에서 길이의 제곱만큼 되짚었다.
  it('handles a long run of punctuation after a URL quickly', () => {
    const started = performance.now()
    const sanitized = sanitizeAuditInput({
      name: `https://${'.'.repeat(60_000)}x`,
    }) as { name: string }
    // 고치기 전에는 몇 초가 걸렸다. 바쁜 CI에서도 흔들리지 않게 넉넉히 잡는다.
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(sanitized.name.length).toBeLessThan(2100)
  })

  it('keeps trailing punctuation outside a stripped URL', () => {
    expect(sanitizeAuditInput('See https://example.com/p?token=t...')).toBe(
      'See https://example.com/p...'
    )
  })

  it('keeps only the first items of a long array and counts the rest', () => {
    const sanitized = sanitizeAuditInput({
      tags: Array.from({ length: 200_000 }, (_, index) => `tag-${index}`),
    }) as { tags: string[] }
    expect(sanitized.tags).toHaveLength(51)
    expect(sanitized.tags[0]).toBe('tag-0')
    expect(sanitized.tags.at(-1)).toBe('…[199950 more items]')
  })

  it('bounds the whole record, however the input is shaped', () => {
    const wide = Object.fromEntries(
      Array.from({ length: 5_000 }, (_, index) => [
        `key-${index}`,
        Array.from({ length: 50 }, () => 'x'.repeat(2_000)),
      ])
    )
    let deep: unknown = 'leaf'
    for (let level = 0; level < 5_000; level += 1) deep = [deep, { deep }]

    for (const input of [wide, deep]) {
      expect(JSON.stringify(sanitizeAuditInput(input)).length).toBeLessThan(
        32 * 1024
      )
    }
  })

  it('repairs text that jsonb would reject', () => {
    const sanitized = sanitizeAuditInput({
      major: 'a\ud800b',
      note: 'x\u0000y',
      cut: `${'a'.repeat(2047)}😀tail`,
      'key\u0000\udc00': 1,
    })
    const stored = JSON.stringify(sanitized)
    expect(stored).not.toMatch(/\\u0000|\\ud[89a-f][0-9a-f]{2}/i)
    expect(sanitized).toMatchObject({ major: 'a\ufffdb', note: 'xy' })
  })
})
