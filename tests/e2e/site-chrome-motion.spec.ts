import { expect, test } from './helpers/test'

/** Site-wide chrome motion: CSS and View Transitions only, on every page. */
test.describe('chrome motion', () => {
  test('wraps a hovered nav link in code brackets', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/en/session', { waitUntil: 'load' })
    const link = page
      .getByRole('navigation', { name: /primary/i })
      .getByRole('link', {
        name: 'Projects',
      })
    const brackets = () =>
      link.evaluate((element) =>
        (['::before', '::after'] as const).map((pseudo) => {
          const style = getComputedStyle(element, pseudo)
          return [style.content, style.opacity]
        })
      )

    expect((await brackets()).map(([, opacity]) => opacity)).toEqual(['0', '0'])
    await link.hover()
    await expect.poll(brackets).toEqual([
      ['"<"', '1'],
      ['">"', '1'],
    ])
  })

  test('blurs the page that scrolls behind the header capsule', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/en/session', { waitUntil: 'load' })
    // Hard 8px stripes behind the capsule: blurred, they melt into one tone.
    await page.evaluate(() => {
      const stripes = document.createElement('div')
      stripes.style.cssText =
        'position:fixed;inset:0 0 auto;height:120px;z-index:40;background:repeating-linear-gradient(90deg,#000 0 8px,#fff 8px 16px)'
      document.body.append(stripes)
    })
    const bar = (await page.locator('.site-header-bar').boundingBox())!
    // An empty stretch of the capsule, between the logo and the links.
    const shot = await page.screenshot({
      clip: { x: bar.x + 260, y: bar.y + 24, width: 96, height: 4 },
    })
    const edge = await page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(0, 0, image.width, 1).data
      const reds = [...pixels].filter((_, index) => index % 4 === 0)
      return Math.max(
        ...reds.slice(1).map((red, index) => Math.abs(red - reds[index]!))
      )
    }, shot.toString('base64'))

    // Neighbouring pixels: about 36 apart at an unblurred stripe edge, 1 blurred.
    expect(edge).toBeLessThan(6)
  })

  test('holds the header still while pages slide past it', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/en/session', { waitUntil: 'networkidle' })
    const bar = (await page.locator('.site-header-bar').boundingBox())!
    await page.evaluate(() => {
      const start = document.startViewTransition.bind(document)
      document.startViewTransition = ((update) => {
        const transition = start(update)
        void transition.ready.then(() => {
          const group = getComputedStyle(
            document.documentElement,
            '::view-transition-group(site-header)'
          )
          const moving = document
            .getAnimations()
            .map(
              ({ effect }) => (effect as KeyframeEffect | null)?.pseudoElement
            )
            .filter((name) => name?.includes('site-header'))
          const seen = [parseFloat(group.width), moving.length].join()
          document.documentElement.dataset.headerInTransition = seen
        })
        return transition
      }) as typeof document.startViewTransition
    })

    await page
      .getByRole('heading', { name: 'E2E Session', exact: true })
      .getByRole('link')
      .click()
    await expect(page.locator('html')).toHaveAttribute(
      'data-header-in-transition',
      `${bar.width},0`
    )
    expect(await page.locator('.site-header-bar').boundingBox()).toEqual(bar)
  })

  test('traces reading progress along the header capsule', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/en/session', { waitUntil: 'load' })
    const progress = () =>
      page
        .locator('.site-header-bar')
        .evaluate(
          (bar) =>
            new DOMMatrixReadOnly(getComputedStyle(bar, '::after').transform).a
        )

    await expect.poll(progress).toBeLessThan(0.02)
    await page.evaluate(() =>
      scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2)
    )
    await expect.poll(progress).toBeGreaterThan(0.4)
    await expect.poll(progress).toBeLessThan(0.6)
  })

  test('sweeps the GDG colours through the footer wordmark on hover', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/en/calendar', { waitUntil: 'load' })
    const wordmark = page.locator('.site-footer-wordmark')
    await wordmark.scrollIntoViewIfNeeded()
    const position = () =>
      wordmark.evaluate(
        (element) => getComputedStyle(element).backgroundPositionX
      )

    expect(await position()).toBe('100%')
    await wordmark.hover()
    // The band has swept across once the background reaches its far end.
    await expect
      .poll(async () => parseFloat(await position()), { timeout: 3_000 })
      .toBe(0)
  })

  test('paints the whole footer wordmark, the dot of its "i" included', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/en/calendar', { waitUntil: 'load' })
    // The letters are a background clipped to the box, so ink above it is lost.
    const inkAboveBox = await page
      .locator('.site-footer-wordmark')
      .evaluate(async (wordmark) => {
        await document.fonts.ready
        const style = getComputedStyle(wordmark)
        const probe = document.createElement('span')
        probe.style.cssText = 'display:inline-block;width:0;height:0'
        wordmark.append(probe)
        const baseline = probe.getBoundingClientRect().bottom
        probe.remove()
        const context = document.createElement('canvas').getContext('2d')!
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        const ascent = context.measureText('i').actualBoundingBoxAscent
        return wordmark.getBoundingClientRect().top - (baseline - ascent)
      })

    expect(inkAboveBox).toBeLessThanOrEqual(0)
  })

  for (const { device, width, height } of [
    { device: 'desktop header', width: 1366, height: 768 },
    { device: 'phone menu', width: 390, height: 844 },
  ]) {
    test(`keeps the section being read when the language changes (${device})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await page.goto('/en?utm_source=poster', { waitUntil: 'networkidle' })
      await page.evaluate(async () => {
        const parts = document.querySelector('[data-scene="parts"]')!
        for (let step = 0; step < 40; step += 1) {
          const gap = parts.getBoundingClientRect().top - innerHeight / 4
          if (Math.abs(gap) < 2) break
          scrollBy({ top: Math.min(gap, 900), behavior: 'instant' })
          await new Promise((resolve) => setTimeout(resolve, 60))
        }
      })
      if (device === 'phone menu') {
        await page.getByRole('button', { name: 'Open navigation menu' }).click()
      }
      await page
        .getByRole('link', { name: /^KO\b/ })
        .filter({ visible: true })
        .first()
        .click()

      await expect(page).toHaveURL(/\/ko\?utm_source=poster#parts-title$/)
      const header = page.locator('.site-header-bar')
      const heading = page.locator('#parts-title')
      await expect
        .poll(async () => {
          const bar = (await header.boundingBox())!
          const title = (await heading.boundingBox())!
          return (
            title.y >= bar.y + bar.height && title.y + title.height < height / 2
          )
        })
        .toBe(true)
    })
  }

  test('keeps the section after leaving the landing page and coming back', async ({
    page,
  }) => {
    // The page left behind stays in the DOM, hidden, with sections of its own.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/en', { waitUntil: 'networkidle' })
    const nav = page.getByRole('navigation', { name: 'Primary navigation' })
    await nav.getByRole('link', { name: 'Sessions' }).click()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Session Log' })
    ).toBeVisible()
    const korean = page
      .getByRole('banner')
      .getByRole('link', { name: /^KO\b/ })
      .filter({ visible: true })
    await korean.hover()
    await expect(korean).toHaveAttribute('href', '/ko/session')

    await page.getByRole('link', { name: 'GDGoC Yonsei home' }).first().click()
    await expect(page.locator('#hero-title')).toBeVisible()
    // Sections take their real height as they come near, which can move the title after one scroll.
    await expect(async () => {
      await page
        .locator('#parts-title')
        .evaluate((title) => title.scrollIntoView({ behavior: 'instant' }))
      await page.mouse.move(0, 0)
      await korean.hover()
      await expect(korean).toHaveAttribute('href', '/ko#parts-title', {
        timeout: 500,
      })
    }).toPass({ timeout: 10_000 })
  })

  test('lets the mobile menu leave instead of vanishing', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/en/session', { waitUntil: 'load' })
    await page.getByRole('button', { name: 'Open navigation menu' }).click()
    const menu = page.locator('#mobile-primary-navigation')
    await expect(menu).toBeVisible()
    await page.waitForTimeout(600)

    await page.getByRole('button', { name: 'Close navigation menu' }).click()
    // Still on its way out a moment after closing, gone once it has left.
    expect(
      await menu.evaluate((dialog) => getComputedStyle(dialog).display)
    ).not.toBe('none')
    await expect(menu).toBeHidden({ timeout: 2_000 })
  })
})
