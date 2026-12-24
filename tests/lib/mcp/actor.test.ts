import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getUserRole, consentRows } = vi.hoisted(() => ({
  getUserRole: vi.fn(),
  consentRows: vi.fn(),
}))
vi.mock('@/lib/server/fetcher/admin/get-user-role', () => ({
  getUserRole: getUserRole,
}))
vi.mock('@/db', () => ({
  db: {
    select: () => ({
      from: () => ({ where: () => ({ limit: () => consentRows() }) }),
    }),
  },
}))

import { actorFromClaims } from '@/lib/mcp/actor'

const CONSENTED_AT = 1_800_000_000
const iat = CONSENTED_AT + 30

describe('actorFromClaims', () => {
  beforeEach(() => {
    getUserRole.mockReset()
    consentRows.mockReset()
    consentRows.mockResolvedValue([
      {
        scopes: ['gyms:read', 'gyms:write', 'gyms:admin', 'offline_access'],
        createdAt: new Date(CONSENTED_AT * 1000),
      },
    ])
  })

  it('returns null when the user was demoted to UNVERIFIED (or deleted)', async () => {
    getUserRole.mockResolvedValue('UNVERIFIED')
    await expect(
      actorFromClaims({ sub: 'u1', scope: 'gyms:read', azp: 'c1', iat })
    ).resolves.toBeNull()
  })

  it('keeps only gyms scopes and reads the role from the database', async () => {
    getUserRole.mockResolvedValue('CORE')
    await expect(
      actorFromClaims({
        sub: 'u1',
        scope: 'openid gyms:read offline_access gyms:write',
        azp: 'c1',
        iat,
      })
    ).resolves.toEqual({
      userId: 'u1',
      role: 'CORE',
      scopes: ['gyms:read', 'gyms:write'],
      via: 'mcp',
      clientId: 'c1',
    })
    expect(getUserRole).toHaveBeenCalledWith('u1')
  })

  it('falls back to client_id when azp is absent', async () => {
    getUserRole.mockResolvedValue('MEMBER')
    await expect(
      actorFromClaims({ sub: 'u1', scope: 'gyms:read', client_id: 'c9', iat })
    ).resolves.toMatchObject({ clientId: 'c9' })
  })

  it('returns null without sub', async () => {
    await expect(actorFromClaims({ scope: 'gyms:read' })).resolves.toBeNull()
    expect(getUserRole).not.toHaveBeenCalled()
  })

  it('returns null once the user disconnected the client', async () => {
    getUserRole.mockResolvedValue('LEAD')
    consentRows.mockResolvedValue([])
    await expect(
      actorFromClaims({ sub: 'u1', scope: 'gyms:read', azp: 'c1', iat })
    ).resolves.toBeNull()
  })

  it('returns null when the token names no client', async () => {
    getUserRole.mockResolvedValue('LEAD')
    await expect(
      actorFromClaims({ sub: 'u1', scope: 'gyms:read', iat })
    ).resolves.toBeNull()
  })

  it('drops token scopes that the current consent no longer covers', async () => {
    getUserRole.mockResolvedValue('LEAD')
    consentRows.mockResolvedValue([
      { scopes: ['gyms:read'], createdAt: new Date(CONSENTED_AT * 1000) },
    ])
    await expect(
      actorFromClaims({
        sub: 'u1',
        scope: 'gyms:read gyms:write gyms:admin',
        azp: 'c1',
        iat,
      })
    ).resolves.toMatchObject({ scopes: ['gyms:read'] })
  })

  it('rejects a token issued before the current consent', async () => {
    getUserRole.mockResolvedValue('LEAD')
    const claims = { sub: 'u1', scope: 'gyms:read', azp: 'c1' }
    await expect(
      actorFromClaims({ ...claims, iat: CONSENTED_AT - 1 })
    ).resolves.toBeNull()
    // 동의와 같은 초에 발급된 토큰은 그 동의로 받은 것이다.
    await expect(
      actorFromClaims({ ...claims, iat: CONSENTED_AT })
    ).resolves.not.toBeNull()
    await expect(actorFromClaims(claims)).resolves.toBeNull()
  })
})
