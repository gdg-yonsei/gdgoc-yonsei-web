import { expect, test } from '../helpers/test'
import { readSeededData } from '../helpers/read-seeded-data'
import { ADMIN_STORAGE_STATE } from '../setup/constants'
import {
  createSession,
  localizedSessionsListPath,
  openDeleteModalAndConfirm,
} from './helpers'

type SeededData = Awaited<ReturnType<typeof readSeededData>>

test.use({ storageState: ADMIN_STORAGE_STATE })

test.describe('sessions CRUD', () => {
  let seededData: SeededData
  let participants: { partId: number; participantId: string }

  test.beforeAll(async () => {
    seededData = await readSeededData()
    participants = {
      partId: seededData.secondPartId,
      participantId: seededData.adminUserId,
    }
  })

  test.describe('read', () => {
    test('reads seeded session detail page', async ({ page }) => {
      await page.goto(`/admin/sessions/${seededData.sessionId}`, {
        waitUntil: 'domcontentloaded',
      })

      await expect(
        page.getByText('E2E Session', { exact: true }).first()
      ).toBeVisible()
    })
  })

  test.describe('update', () => {
    test('updates a newly created session', async ({ page }) => {
      const sessionName = `CRUD Session ${Date.now().toString()}`
      const updatedSessionName = `${sessionName} Updated`

      await createSession(page, sessionName, participants)
      await page
        .locator('a[href*="/admin/sessions/"]')
        .filter({ hasText: sessionName })
        .last()
        .click()
      await expect(page).toHaveURL(/\/admin\/sessions\/[^/]+$/)

      await page.getByRole('link', { name: 'Edit' }).click()
      await expect(page).toHaveURL(/\/admin\/sessions\/.+\/edit$/)
      await page
        .getByRole('textbox', { name: 'Name (English)' })
        .fill(updatedSessionName)
      await page.getByRole('button', { name: 'Submit' }).click()

      await expect(
        page.getByText(updatedSessionName, { exact: true }).first()
      ).toBeVisible()
    })
  })

  test.describe('delete', () => {
    test('deletes a newly created session', async ({ page }) => {
      const sessionName = `CRUD Session ${Date.now().toString()}`

      await createSession(page, sessionName, participants)
      await page
        .locator('a[href*="/admin/sessions/"]')
        .filter({ hasText: sessionName })
        .last()
        .click()

      await openDeleteModalAndConfirm(page)
      await expect(page).toHaveURL(localizedSessionsListPath)
      await expect(page.getByRole('link', { name: sessionName })).toHaveCount(0)
    })
  })
})
