import { expect, test } from './helpers/test'
import { withoutServer } from './helpers/without-server'
import { readSeededData } from './helpers/read-seeded-data'

test.describe('public instant navigation shells', () => {
  test.describe.configure({ timeout: 90_000 })

  test('homepage to project index exposes a useful shared shell', async ({
    page,
  }) => {
    await page.goto('/en')

    await withoutServer(page, async () => {
      await page.locator('a[href="/en/project"]').first().click()
      await page.waitForURL((url) => url.pathname === '/en/project')
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'Projects', exact: true })
      ).toBeVisible()
      await expect(page.getByTestId('project-showcase-shell')).toBeVisible()
    })
  })

  test('homepage to session index exposes a useful shared shell', async ({
    page,
  }) => {
    await page.goto('/en')

    await withoutServer(page, async () => {
      await page.locator('a[href="/en/session"]').first().click()
      await page.waitForURL((url) => url.pathname === '/en/session')
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'Session Log' })
      ).toBeVisible()
      await expect(page.getByTestId('session-log-shell')).toBeVisible()
    })
  })

  test('member index to a generation is prefetched for a likely navigation', async ({
    page,
  }) => {
    const seededData = await readSeededData()
    const destination = `/en/member/${seededData.generationName}`

    await page.goto('/en/member')
    const generationLink = page.locator(`a[href="${destination}"]`)
    await expect(generationLink).toBeVisible()

    await withoutServer(page, async () => {
      await generationLink.click()
      await page.waitForURL((url) => url.pathname === destination)
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: `${seededData.generationName} Cohort Members`,
        })
      ).toBeVisible()
    })
  })

  test('project index to a generation is prefetched for a likely navigation', async ({
    page,
  }) => {
    const seededData = await readSeededData()
    const destination = `/en/project/${seededData.generationName}`

    await page.goto('/en/project')
    const generationLink = page.locator(`a[href="${destination}"]`)
    await expect(generationLink).toBeVisible()

    await withoutServer(page, async () => {
      await generationLink.click()
      await page.waitForURL((url) => url.pathname === destination)
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: `${seededData.generationName} Cohort Projects`,
        })
      ).toBeVisible()
    })
  })

  test('project generation to detail shows the prefetched project immediately', async ({
    page,
  }) => {
    const seededData = await readSeededData()
    const listPath = `/en/project/${seededData.generationName}`
    const destination = `${listPath}/${seededData.projectId}`

    await page.goto(listPath)
    const projectLink = page.locator(`a[href="${destination}"]`)
    await expect(projectLink).toBeVisible()

    await withoutServer(page, async () => {
      await projectLink.click()
      await page.waitForURL((url) => url.pathname === destination)
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'E2E Project' })
      ).toBeVisible()
    })
  })

  test('session index to a generation is prefetched for a likely navigation', async ({
    page,
  }) => {
    const seededData = await readSeededData()
    const destination = `/en/session/${seededData.generationName}`

    await page.goto('/en/session')
    const generationLink = page.locator(`a[href="${destination}"]`)
    await expect(generationLink).toBeVisible()

    await withoutServer(page, async () => {
      await generationLink.click()
      await page.waitForURL((url) => url.pathname === destination)
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', {
          level: 1,
          name: `${seededData.generationName} Cohort Sessions`,
        })
      ).toBeVisible()
    })
  })

  test('session generation to detail shows the prefetched session immediately', async ({
    page,
  }) => {
    const seededData = await readSeededData()
    const listPath = `/en/session/${seededData.generationName}`
    const destination = `${listPath}/${seededData.sessionId}`

    await page.goto(listPath)
    const sessionLink = page.locator(`a[href="${destination}"]`)
    await expect(sessionLink).toBeVisible()

    await withoutServer(page, async () => {
      await sessionLink.click()
      await page.waitForURL((url) => url.pathname === destination)
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'E2E Session' })
      ).toBeVisible()
    })
  })
})
