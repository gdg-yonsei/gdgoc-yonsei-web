import { beforeEach, describe, expect, it, vi } from 'vitest'

const { updates, batch, deleteWhere, deleteTable } = vi.hoisted(() => {
  const updates: Record<string, unknown>[] = []
  const deleteWhere = vi.fn()
  return {
    updates,
    batch: vi.fn(async (statements: unknown[]) => statements),
    deleteWhere,
    deleteTable: vi.fn(() => ({ where: deleteWhere })),
  }
})

vi.mock('@/db', () => ({
  db: {
    batch,
    delete: deleteTable,
    select: () => ({ from: () => undefined }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values)
        return { where: () => undefined }
      },
    }),
  },
}))

import {
  listMcpAuditLog,
  revokeMcpConnection,
} from '@/lib/server/services/admin/mcp-connections'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { verification } from '@/db/schema/verification-tokens'
import type { Actor } from '@/lib/server/services/admin/types'

const member: Actor = {
  userId: 'me',
  role: 'MEMBER',
  scopes: 'session',
  via: 'web',
}

beforeEach(() => {
  vi.clearAllMocks()
  updates.length = 0
})

describe('revokeMcpConnection', () => {
  it('deletes outstanding codes with a condition evaluated in the database', async () => {
    expect(await revokeMcpConnection(member, 'client-"1')).toMatchObject({
      ok: true,
    })
    // 실제 저장 형식과 맞는지는 mcp-connections-revoke.test.ts가 로컬 D1로 확인한다.
    expect(deleteTable).toHaveBeenCalledWith(verification)
    const condition = deleteWhere.mock.calls[1]![0]
    expect(new SQLiteSyncDialect().sqlToQuery(condition).params).toEqual([
      '"type":"authorization_code"',
      '"userId":"me"',
      '"client_id":"client-\\"1"',
    ])
  })

  it('deletes the consent and revokes refresh and access tokens', async () => {
    await expect(revokeMcpConnection(member, 'client-1')).resolves.toEqual({
      ok: true,
      data: { clientId: 'client-1' },
    })
    // 동의·코드·토큰·요청은 한 batch에서 함께 바뀐다.
    expect(batch).toHaveBeenCalledTimes(1)
    const revoked = updates.filter((values) => 'revoked' in values)
    expect(revoked).toHaveLength(2)
    for (const values of revoked) {
      expect(values.revoked).toBeInstanceOf(Date)
    }
    // 이 연결이 남긴 확정 요청도 함께 거절된다.
    expect(updates).toContainEqual(
      expect.objectContaining({ status: 'rejected' })
    )
  })

  // batch가 되돌려져 토큰이 그대로인지는 mcp-connections-revoke.test.ts가 로컬 D1로 확인한다.
  it('reports a connection that is already gone', async () => {
    batch.mockRejectedValueOnce(new Error('D1_ERROR: malformed JSON'))

    await expect(
      revokeMcpConnection(member, 'client-1')
    ).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' })
  })

  it('rejects an empty client id', async () => {
    await expect(revokeMcpConnection(member, ' ')).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(batch).not.toHaveBeenCalled()
  })
})

describe('listMcpAuditLog', () => {
  it('lets only LEAD read every member’s audit log', async () => {
    await expect(
      listMcpAuditLog(member, { allUsers: true })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})
