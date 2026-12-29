import { randomUUID } from 'node:crypto'
import { expect, test } from './helpers/test'
import { eq } from 'drizzle-orm'
import {
  analyticsPageViews,
  analyticsSessions,
} from '../../db/schema/analytics'
import { e2eDatabase } from './helpers/database'
import {
  MEMBER_STORAGE_STATE,
  UNVERIFIED_STORAGE_STATE,
} from './setup/constants'

test.describe('member', () => {
  test.use({ storageState: MEMBER_STORAGE_STATE })

  test('sees collected visits on every analytics tab', async ({ page }) => {
    const sessionId = randomUUID()
    const visitorId = randomUUID()
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
    try {
      await e2eDatabase.insert(analyticsSessions).values({
        id: sessionId,
        visitorId,
        startedAt: yesterday,
        lastSeenAt: new Date(),
        isNewVisitor: true,
        isInternal: false,
        landingPath: '/ko/e2e-analytics',
        referrerHost: 'google.com',
        channel: 'Organic Search',
        deviceType: 'mobile',
        browser: 'Safari',
        os: 'iOS',
        country: 'KR',
      })
      await e2eDatabase.insert(analyticsPageViews).values({
        id: randomUUID(),
        sessionId,
        visitorId,
        occurredAt: yesterday,
        sequence: 1,
        path: '/ko/e2e-analytics',
        locale: 'ko',
        title: 'E2E 분석 | GDGoC Yonsei',
        engagementMs: 30000,
        maxScrollPercent: 80,
      })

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
      await e2eDatabase
        .delete(analyticsSessions)
        .where(eq(analyticsSessions.id, sessionId))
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
