import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import {
  MEMBER_STORAGE_STATE,
  UNVERIFIED_STORAGE_STATE,
} from './setup/constants'
import { openE2EDatabase } from './setup/database'

test.describe('member', () => {
  test.use({ storageState: MEMBER_STORAGE_STATE })

  test('sees collected visits on every analytics tab', async ({ page }) => {
    const database = await openE2EDatabase()
    const now = Date.now()
    const yesterday = now - 24 * 60 * 60 * 1000
    const sessionId = randomUUID()
    const visitorId = randomUUID()
    try {
      await database.rows(
        `insert into analytics_sessions (id, "visitorId", "startedAt", "lastSeenAt", "isNewVisitor", "isInternal",
          "landingPath", "referrerHost", channel, "deviceType", browser, os, country)
        values (?, ?, ?, ?, true, false, '/ko/e2e-analytics', 'google.com', 'Organic Search', 'mobile', 'Safari',
          'iOS', 'KR')`,
        sessionId,
        visitorId,
        yesterday,
        now
      )
      await database.rows(
        `insert into analytics_page_views (id, "sessionId", "visitorId", "occurredAt", sequence, path, locale, title,
          "engagementMs", "maxScrollPercent")
        values (?, ?, ?, ?, 1, '/ko/e2e-analytics', 'ko', 'E2E 분석 | GDGoC Yonsei', 30000, 80)`,
        randomUUID(),
        sessionId,
        visitorId,
        yesterday
      )

      await page.goto('/admin/analytics?range=7d')
      await expect(
        page.getByRole('heading', { level: 1, name: 'Analytics' })
      ).toBeVisible()
      await expect(page.getByRole('figure', { name: 'Trend' })).toBeVisible()

      for (const [tab, marker] of [
        ['Acquisition', 'Sessions by channel'],
        ['Engagement', 'E2E 분석'],
        ['Audience', 'Weekly retention'],
        ['Performance', 'Core Web Vitals (75th percentile)'],
        ['Explore', 'Break down by'],
      ] as const) {
        await page.getByRole('link', { name: tab }).click()
        await expect(page.getByText(marker).first()).toBeVisible()
        await expect(page).toHaveURL(/range=7d/)
      }

      await page.getByRole('link', { name: 'Engagement' }).click()
      await expect(page).toHaveURL(/\/admin\/analytics\/engagement\?/)
      // Cached navigations keep the previous tab mounted while it hides, so a
      // page-wide `.first()` can grab Explore's CSV link. Scope to the Pages table.
      const pagesCsv = page
        .getByRole('region', { name: 'Pages' })
        .getByRole('link', { name: 'Download CSV' })
      await expect(pagesCsv).toHaveAttribute('href', /report=pages/)
      const download = page.waitForEvent('download')
      await pagesCsv.click()
      expect((await download).suggestedFilename()).toBe(
        'gdgoc-analytics-pages.csv'
      )
    } finally {
      await database.rows(
        'delete from analytics_sessions where id = ?',
        sessionId
      )
      await database.dispose()
    }
  })
})

test.describe('unverified', () => {
  test.use({ storageState: UNVERIFIED_STORAGE_STATE })

  test('cannot open analytics', async ({ page }) => {
    await page.goto('/admin/analytics', { waitUntil: 'domcontentloaded' })
    await expect(
      page.getByRole('heading', { level: 1, name: '403 Forbidden' })
    ).toBeVisible()
  })
})
