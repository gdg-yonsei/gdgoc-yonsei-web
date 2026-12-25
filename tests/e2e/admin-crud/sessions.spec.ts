import { expect, test, type Page } from '../helpers/test'
import { readSeededData } from '../helpers/read-seeded-data'
import { ADMIN_STORAGE_STATE } from '../setup/constants'
import { openDeleteModalAndConfirm, setHiddenInputValue } from './helpers'

type SeededData = Awaited<ReturnType<typeof readSeededData>>

test.use({ storageState: ADMIN_STORAGE_STATE })
const localizedSessionsListPath = /\/(?:en|ko)\/admin\/sessions$/

async function createSession(
  page: Page,
  sessionName: string,
  seededData: SeededData
) {
  // 스크립트가 준비되기 전에 누르면 클릭이 사라진다. Worker는 화면을 Next보다 먼저 보여 줘 그 틈이 드러난다.
  await page.goto('/admin/sessions/create', { waitUntil: 'networkidle' })
  await page.locator('input[name="name"]').fill(sessionName)
  await page
    .getByRole('tab', { name: /^(Korean|한국어)/ })
    .nth(0)
    .click()
  await page.locator('input[name="nameKo"]').fill('CRUD 세션')
  await page.locator('input[name="location"]').fill('Room 501')
  await page
    .getByRole('tab', { name: /^(Korean|한국어)/ })
    .nth(1)
    .click()
  await page.locator('input[name="locationKo"]').fill('501호')
  await page.locator('textarea[name="description"]').fill('Session description')
  await page
    .getByRole('tab', { name: /^(Korean|한국어)/ })
    .nth(2)
    .click()
  await page.locator('textarea[name="descriptionKo"]').fill('세션 설명입니다.')
  await page.locator('input[name="maxCapacity"]').fill('20')
  await page.locator('input[name="startAt"]').fill('2027-03-20T10:00')
  await page.locator('input[name="endAt"]').fill('2027-03-20T12:00')

  await setHiddenInputValue(page, 'partId', seededData.secondPartId.toString())
  await setHiddenInputValue(
    page,
    'participantId',
    JSON.stringify([seededData.adminUserId])
  )

  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page).toHaveURL(localizedSessionsListPath)
}

test.describe('sessions CRUD', () => {
  let seededData: SeededData

  test.beforeAll(async () => {
    seededData = await readSeededData()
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

      await createSession(page, sessionName, seededData)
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

      await createSession(page, sessionName, seededData)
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
