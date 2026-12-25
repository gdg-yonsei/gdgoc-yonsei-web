import { expect, type Page } from '@playwright/test'

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function setHiddenInputValue(
  page: Page,
  name: string,
  value: string
) {
  await page.evaluate(
    ({ inputName, inputValue }) => {
      const input = document.querySelector<HTMLInputElement>(
        `input[name="${inputName}"]`
      )

      if (!input) {
        throw new Error(`Input not found: ${inputName}`)
      }

      input.value = inputValue
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    },
    {
      inputName: name,
      inputValue: value,
    }
  )
}

export async function setAdminGenerationScope(page: Page, scopeName: string) {
  const scopeSelect = page
    .locator(
      'select[aria-label="Current Scope"], select[aria-label="현재 범위"], select[aria-label="Generation"], select[aria-label="기수"]'
    )
    .first()

  await expect(scopeSelect).toBeVisible()
  await scopeSelect.selectOption({ label: scopeName })
}

export async function openDeleteModalAndConfirm(page: Page) {
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(
    page.getByText('Are you sure you want to delete this data?')
  ).toBeVisible()
  await page.getByRole('button', { name: 'Confirm' }).click()
}

export async function openDeleteModalAndCancel(page: Page) {
  await page.getByRole('button', { name: 'Delete' }).click()
  await expect(
    page.getByText('Are you sure you want to delete this data?')
  ).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
}

export const localizedSessionsListPath = /\/(?:en|ko)\/admin\/sessions$/

/** 세션 만들기 화면을 채워 저장하고 목록으로 돌아온다. */
export async function createSession(
  page: Page,
  sessionName: string,
  {
    partId,
    participantId,
    mainImage,
  }: { partId: number; participantId: string; mainImage?: string }
) {
  await page.goto('/admin/sessions/create', { waitUntil: 'domcontentloaded' })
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

  await setHiddenInputValue(page, 'partId', partId.toString())
  await setHiddenInputValue(
    page,
    'participantId',
    JSON.stringify([participantId])
  )
  if (mainImage) await setHiddenInputValue(page, 'mainImage', mainImage)

  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page).toHaveURL(localizedSessionsListPath)
}
