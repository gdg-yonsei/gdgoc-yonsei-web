import type { Page } from '@playwright/test'
import { expect, test } from '../helpers/test'
import { readSeededData } from '../helpers/read-seeded-data'
import { ADMIN_STORAGE_STATE } from '../setup/constants'
import { createSession, setAdminGenerationScope } from './helpers'

type SeededData = Awaited<ReturnType<typeof readSeededData>>

test.use({ storageState: ADMIN_STORAGE_STATE })

/** 뜬 확인 창의 종류를 모으고, `answer`에 따라 나가거나 남는다. */
function answerDialogs(page: Page, answer: { leave: boolean }) {
  const seen: string[] = []
  page.on('dialog', (dialog) => {
    seen.push(dialog.type())
    void (answer.leave ? dialog.accept() : dialog.dismiss())
  })
  return seen
}

test.describe('session form', () => {
  let seededData: SeededData
  test.beforeAll(async () => {
    seededData = await readSeededData()
  })

  test('asks before losing unsaved input, whichever way the page is left', async ({
    page,
  }) => {
    const answer = { leave: false }
    const dialogs = answerDialogs(page, answer)
    // 화면 안 링크로 들어와야 뒤로 가기가 클라이언트 라우터를 지난다.
    await page.goto('/admin/sessions', { waitUntil: 'networkidle' })
    const create = page.locator('a[href$="/admin/sessions/create"]').first()
    await create.click()
    await expect(page).toHaveURL(/\/sessions\/create$/)

    const name = page.locator('input[name="name"]')
    const partsLink = page.locator('a[href$="/admin/parts"]').first()

    // 바뀐 것이 없으면 묻지 않는다.
    await partsLink.click()
    await expect(page).toHaveURL(/\/admin\/parts$/)
    expect(dialogs).toEqual([])

    await page.goBack()
    await expect(page).toHaveURL(/\/sessions\/create$/)
    await name.click()
    await name.fill('Unsaved session')

    await partsLink.click()
    await expect.poll(() => dialogs).toEqual(['confirm'])
    await expect(page).toHaveURL(/\/sessions\/create$/)
    await expect(name).toHaveValue('Unsaved session')

    await page.evaluate(() => history.back())
    await expect.poll(() => dialogs).toEqual(['confirm', 'confirm'])
    await expect(page).toHaveURL(/\/sessions\/create$/)
    await expect(name).toHaveValue('Unsaved session')

    await page.evaluate(() => setTimeout(() => location.reload()))
    await expect
      .poll(() => dialogs)
      .toEqual(['confirm', 'confirm', 'beforeunload'])
    await expect(name).toHaveValue('Unsaved session')

    answer.leave = true
    await partsLink.click()
    await expect(page).toHaveURL(/\/admin\/parts$/)
    expect(dialogs).toHaveLength(4)

    // 돌아오면 숨겨 둔 화면이 입력과 함께 되살아난다. 그 입력도 저장하지 않은 것으로 다뤄야 한다.
    await page.goBack()
    await expect(page).toHaveURL(/\/sessions\/create$/)
    await expect(name).toHaveValue('Unsaved session')
    await partsLink.click()
    await expect(page).toHaveURL(/\/admin\/parts$/)
    expect(dialogs).toHaveLength(5)
  })

  test('keeps the input when the connection drops while saving', async ({
    page,
    context,
  }) => {
    await page.goto(`/admin/sessions/${seededData.sessionId}/edit`, {
      waitUntil: 'networkidle',
    })
    await page.locator('input[name="name"]').fill('Edited offline')
    await page.locator('input[name="maxCapacity"]').fill('20')
    await context.setOffline(true)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(
      page.getByText('Not saved. Try again in a moment.')
    ).toBeVisible()
    await expect(page.locator('input[name="name"]')).toHaveValue(
      'Edited offline'
    )
  })

  test('saves without asking', async ({ page }) => {
    const dialogs = answerDialogs(page, { leave: true })
    await createSession(page, `Record form ${Date.now().toString()}`, {
      partId: seededData.secondPartId,
      participantId: seededData.adminUserId,
    })
    await expect(page).toHaveURL(/\/admin\/sessions$/)
    expect(dialogs).toEqual([])

    // 화면 안 이동은 지난 화면을 숨겨 두었다가 다시 쓴다. 저장한 내용이 다음 등록에 남으면 안 된다.
    await page.locator('a[href$="/admin/sessions/create"]').first().click()
    await expect(page).toHaveURL(/\/sessions\/create$/)
    await expect(page.locator('input[name="name"]:visible')).toHaveValue('')
    await expect(page.getByText('0 selected')).toBeVisible()
  })

  test('lets the operator pick a generation in place and keeps input when it changes', async ({
    page,
  }) => {
    await page.goto('/admin/sessions/create', { waitUntil: 'networkidle' })
    const scope = page.locator('select[aria-label="Generation"]').first()
    await scope.selectOption('all')
    await expect(
      page.getByRole('heading', { name: 'Which generation is this for?' })
    ).toBeVisible()

    await page
      .getByRole('button', { name: seededData.secondGenerationName })
      .click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      seededData.secondGenerationName
    )
    await page.locator('input[name="name"]').fill('Kept')

    await setAdminGenerationScope(page, seededData.generationName)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      seededData.generationName
    )
    await expect(page.locator('input[name="name"]')).toHaveValue('Kept')
    await expect(page.locator('input[name="partId"]:checked')).toHaveCount(1)
  })
})
