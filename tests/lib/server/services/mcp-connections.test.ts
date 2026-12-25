import { beforeEach, describe, expect, it, vi } from 'vitest'

const { deleted, updates, transaction, deleteWhere, deleteTable } = vi.hoisted(
  () => {
    const deleted = vi.fn()
    const updates: Record<string, unknown>[] = []
    const deleteWhere = vi.fn()
    const deleteTable = vi.fn(() => ({ where: deleteWhere }))
    const tx = {
      delete: deleteTable,
      update: () => ({
        set: (values: Record<string, unknown>) => {
          updates.push(values)
          return { where: async () => undefined }
        },
      }),
    }
    const transaction = vi.fn(
      async (work: (client: typeof tx) => Promise<unknown>) => work(tx)
    )
    return { deleted, updates, transaction, deleteWhere, deleteTable }
  }
)

vi.mock('@/db', () => ({ db: { transaction } }))

import {
  listMcpAuditLog,
  revokeMcpConnection,
} from '@/lib/server/services/admin/mcp-connections'
import { PgDialect } from 'drizzle-orm/pg-core'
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
  deleteWhere.mockReturnValue({ returning: deleted })
})

describe('revokeMcpConnection', () => {
  it('deletes outstanding codes with a condition evaluated in the database', async () => {
    deleted.mockResolvedValue([{ id: 'consent-1' }])

    expect(await revokeMcpConnection(member, 'client-"1')).toMatchObject({
      ok: true,
    })
    // 실제 저장 형식과 맞는지는 mcp-connections-revoke.test.ts가 메모리 Postgres로 확인한다.
    expect(deleteTable).toHaveBeenCalledWith(verification)
    const condition = deleteWhere.mock.calls[1]![0]
    expect(new PgDialect().sqlToQuery(condition).params).toEqual([
      '"type":"authorization_code"',
      '"userId":"me"',
      '"client_id":"client-\\"1"',
    ])
  })

  it('deletes the consent and revokes refresh and access tokens', async () => {
    deleted.mockResolvedValue([{ id: 'consent-1' }])

    await expect(revokeMcpConnection(member, 'client-1')).resolves.toEqual({
      ok: true,
      data: { clientId: 'client-1' },
    })
    expect(transaction).toHaveBeenCalledTimes(1)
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

  it('reports a connection that is already gone without touching tokens', async () => {
    deleted.mockResolvedValue([])

    await expect(
      revokeMcpConnection(member, 'client-1')
    ).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(updates).toHaveLength(0)
  })

  it('rejects an empty client id', async () => {
    await expect(revokeMcpConnection(member, ' ')).resolves.toMatchObject({
      ok: false,
      code: 'VALIDATION',
    })
    expect(transaction).not.toHaveBeenCalled()
  })
})

describe('listMcpAuditLog', () => {
  it('lets only LEAD read every member’s audit log', async () => {
    await expect(
      listMcpAuditLog(member, { allUsers: true })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })
})
