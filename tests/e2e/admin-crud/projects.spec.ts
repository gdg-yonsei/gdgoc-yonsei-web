import { expect, test, type Page } from '../helpers/test'
import { readSeededData } from '../helpers/read-seeded-data'
import { ADMIN_STORAGE_STATE } from '../setup/constants'
import { openDeleteModalAndConfirm, setHiddenInputValue } from './helpers'

type SeededData = Awaited<ReturnType<typeof readSeededData>>

test.use({ storageState: ADMIN_STORAGE_STATE })
const localizedProjectsListPath = /\/(?:en|ko)\/admin\/projects$/

async function createProject(
  page: Page,
  projectName: string,
  projectNameKo = 'CRUD 프로젝트'
) {
  // 스크립트가 준비되기 전에 누르면 클릭이 사라진다. Worker는 화면을 Next보다 먼저 보여 줘 그 틈이 드러난다.
  await page.goto('/admin/projects/create', { waitUntil: 'networkidle' })
  await page.locator('input[name="name"]').fill(projectName)
  await page
    .getByRole('tab', { name: /^(Korean|한국어)/ })
    .nth(0)
    .click()
  await page.locator('input[name="nameKo"]').fill(projectNameKo)
  await page
    .locator('textarea[name="description"]')
    .fill('One-line description for project')
  await page
    .getByRole('tab', { name: /^(Korean|한국어)/ })
    .nth(1)
    .click()
  await page
    .locator('textarea[name="descriptionKo"]')
    .fill('프로젝트 한 줄 설명')
  await page
    .locator('textarea[name="content"]')
    .fill('## Project English Content')
  await page
    .getByRole('tab', { name: /^(Korean|한국어)/ })
    .nth(2)
    .click()
  await page
    .locator('textarea[name="contentKo"]')
    .fill('## 프로젝트 한국어 내용')

  await page.getByRole('button', { name: /테스터관리/ }).click()

  const stack = page.getByRole('combobox', { name: /^(Tech stack|기술 스택)$/ })
  await stack.fill('Next.js')
  await stack.press('Enter')
  await stack.fill('firebase,')
  await page
    .locator('input[name="repoUrl"]')
    .fill('https://github.com/gdg-yonsei/e2e-project')

  await setHiddenInputValue(page, 'mainImage', '/project-default.png')
  await setHiddenInputValue(
    page,
    'contentImages',
    JSON.stringify(['/project-default.png'])
  )

  await page.getByRole('button', { name: 'Submit' }).click()
  await expect(page).toHaveURL(localizedProjectsListPath)
}

test.describe('projects CRUD', () => {
  let seededData: SeededData

  test.beforeAll(async () => {
    seededData = await readSeededData()
  })

  test.describe('read', () => {
    test('reads seeded project detail page', async ({ page }) => {
      await page.goto(`/admin/projects/${seededData.projectId}`, {
        waitUntil: 'domcontentloaded',
      })

      await expect(
        page.getByText('E2E Project', { exact: true }).first()
      ).toBeVisible()
    })
  })

  test.describe('update', () => {
    test('updates a newly created project', async ({ page }) => {
      const projectName = `CRUD Project ${Date.now().toString()}`
      const updatedProjectName = `${projectName} Updated`

      await createProject(page, projectName)
      await page.getByRole('link', { name: projectName }).click()
      await expect(page.getByText(projectName, { exact: true })).toBeVisible()
      await expect(page.getByText('Next.js', { exact: true })).toBeVisible()
      await expect(page.getByText('firebase', { exact: true })).toBeVisible()

      await page.getByRole('link', { name: /^(Edit|수정)$/ }).click()
      await expect(page).toHaveURL(/\/admin\/projects\/.+\/edit$/)
      await page
        .getByRole('tab', { name: /^English/ })
        .nth(0)
        .click()
      await page
        .getByRole('textbox', { name: /^(Name \(English\)|영문 이름)$/ })
        .fill(updatedProjectName)
      await page.getByRole('button', { name: 'Submit' }).click()

      await expect(
        page.getByText(updatedProjectName, { exact: true }).first()
      ).toBeVisible()
    })

    test('invalidates localized public caches after admin update and keeps admin fresh', async ({
      page,
    }) => {
      test.setTimeout(90_000)

      const suffix = Date.now().toString()
      const projectName = `Cache Project ${suffix}`
      const projectNameKo = `캐시 프로젝트 ${suffix}`
      const updatedProjectName = `Cache Project Updated ${suffix}`
      const updatedProjectNameKo = `캐시 프로젝트 수정 ${suffix}`

      await createProject(page, projectName, projectNameKo)

      await page.goto(`/en/project/${seededData.secondGenerationName}`, {
        waitUntil: 'domcontentloaded',
      })
      await expect(
        page.getByRole('heading', { name: projectName, exact: true }).first()
      ).toBeVisible()
      const card = page.getByRole('listitem').filter({
        has: page.getByRole('heading', { name: projectName, exact: true }),
      })
      await expect(card.getByText('Next.js', { exact: true })).toBeVisible()
      await expect(
        card.getByRole('link', { name: `Source: ${projectName}` })
      ).toHaveAttribute('href', 'https://github.com/gdg-yonsei/e2e-project')
      await card
        .getByRole('heading', { name: projectName, exact: true })
        .click()
      await expect(
        page.getByRole('heading', { level: 1, name: projectName })
      ).toBeVisible()
      await expect(
        page
          .getByRole('complementary', { name: 'Project details' })
          .getByText('Next.js', { exact: true })
      ).toBeVisible()

      await page.goto(`/ko/project/${seededData.secondGenerationName}`, {
        waitUntil: 'domcontentloaded',
      })
      await expect(
        page.getByRole('heading', { name: projectNameKo, exact: true }).first()
      ).toBeVisible()

      await page.goto('/admin/projects', { waitUntil: 'domcontentloaded' })
      await page
        .getByRole('link')
        .filter({ hasText: projectName })
        .first()
        .click()
      await page.getByRole('link', { name: /^(Edit|수정)$/ }).click()
      await expect(page).toHaveURL(/\/admin\/projects\/.+\/edit$/)
      await page
        .getByRole('tab', { name: /^English/ })
        .nth(0)
        .click()
      await page
        .getByRole('textbox', { name: /^(Name \(English\)|영문 이름)$/ })
        .fill(updatedProjectName)
      await page
        .getByRole('tab', { name: /^(Korean|한국어)/ })
        .nth(0)
        .click()
      await page
        .getByRole('textbox', { name: /^(Name \(Korean\)|한글 이름)$/ })
        .fill(updatedProjectNameKo)
      await page.getByRole('button', { name: /^(Submit|저장)$/ }).click()

      await expect(
        page.getByText(updatedProjectName, { exact: true }).first()
      ).toBeVisible()

      await page.goto('/admin/projects', { waitUntil: 'domcontentloaded' })
      await expect(
        page.getByRole('link').filter({ hasText: updatedProjectName }).first()
      ).toBeVisible()
      await expect(page.getByText(projectName, { exact: true })).toHaveCount(0)

      await page.goto(`/en/project/${seededData.secondGenerationName}`, {
        waitUntil: 'domcontentloaded',
      })
      await expect(
        page
          .getByRole('heading', { name: updatedProjectName, exact: true })
          .first()
      ).toBeVisible()
      await expect(
        page.getByRole('heading', { name: projectName, exact: true })
      ).toHaveCount(0)

      await page.goto(`/ko/project/${seededData.secondGenerationName}`, {
        waitUntil: 'domcontentloaded',
      })
      await expect(
        page
          .getByRole('heading', { name: updatedProjectNameKo, exact: true })
          .first()
      ).toBeVisible()
      await expect(
        page.getByRole('heading', { name: projectNameKo, exact: true })
      ).toHaveCount(0)
    })
  })

  test.describe('delete', () => {
    test('deletes a newly created project', async ({ page }) => {
      const projectName = `CRUD Project ${Date.now().toString()}`

      await createProject(page, projectName)
      await page.getByRole('link', { name: projectName }).click()

      await openDeleteModalAndConfirm(page)
      await expect(page).toHaveURL(localizedProjectsListPath)
      await expect(page.getByRole('link', { name: projectName })).toHaveCount(0)
    })
  })
})
