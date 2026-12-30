import { describe, expect, it, vi } from 'vitest'

const tasks = vi.hoisted(() => ({
  pruneExpiredAnalytics: vi.fn(),
  cleanUpAllAbandonedUploads: vi.fn(),
  pruneUnusedOauthClients: vi.fn(),
  runStoredImageMaintenance: vi.fn(),
}))
vi.mock('@/lib/mcp/client-registry', () => tasks)
vi.mock('@/lib/server/services/admin/images/maintenance', () => tasks)
vi.mock('@/lib/server/analytics/collect/retention', () => tasks)
vi.mock('@/lib/server/services/admin/images/lifecycle', () => tasks)

const { backUpDatabase } = vi.hoisted(() => ({ backUpDatabase: vi.fn() }))
vi.mock('@/lib/server/backup', () => ({ backUpDatabase }))

const gate = vi.hoisted(() => ({ mayRemoveImages: vi.fn(async () => true) }))
vi.mock('@/lib/server/storage/removal-gate', () => gate)

import { runDailyMaintenance } from '@/lib/server/maintenance'

describe('runDailyMaintenance', () => {
  it('runs every task even when one of them fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const now = new Date('2026-12-25T00:00:00Z')
    for (const task of Object.values(tasks)) {
      task.mockRejectedValue(new Error('down'))
    }
    await runDailyMaintenance(now)
    for (const task of Object.values(tasks)) {
      expect(task).toHaveBeenCalledWith(now)
    }
    expect(error).toHaveBeenCalledTimes(Object.keys(tasks).length)
    error.mockRestore()
  })

  it('backs up the database before anything is removed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    for (const task of Object.values(tasks)) task.mockReset()
    let removals = -1
    backUpDatabase.mockImplementationOnce(async () => {
      removals = tasks.pruneExpiredAnalytics.mock.calls.length
      throw new Error('down')
    })
    const now = new Date('2026-12-25T00:00:00Z')
    await runDailyMaintenance(now)
    expect(backUpDatabase).toHaveBeenCalledWith(now)
    expect(removals).toBe(0)
    expect(error).toHaveBeenCalledOnce()
    expect(tasks.pruneExpiredAnalytics).toHaveBeenCalledOnce()
    error.mockRestore()
  })

  it('removes nothing until the final data copy is marked complete', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const task of Object.values(tasks)) task.mockClear()
    backUpDatabase.mockClear()
    gate.mayRemoveImages.mockResolvedValueOnce(false)
    await runDailyMaintenance(new Date())
    expect(backUpDatabase).toHaveBeenCalledOnce()
    for (const task of Object.values(tasks)) expect(task).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
