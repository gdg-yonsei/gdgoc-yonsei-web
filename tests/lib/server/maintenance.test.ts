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
})
