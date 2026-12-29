import { expect, test } from './helpers/test'
import { readSeededData } from './helpers/read-seeded-data'

/* Layout regressions here depend on real font metrics and viewport-relative type sizes. */

test('hero title stays on one line on wide screens', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/en', { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)

  const title = page.getByRole('heading', { level: 1, name: /GDGoC Yonsei/ })
  // Let the entrance animation finish before taking the resting measurements.
  await title.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished))
  )

  const tops = await title
    .locator('.hero-word')
    .evaluateAll((words) =>
      words.map((word) => Math.round(word.getBoundingClientRect().top))
    )
  expect(tops).toHaveLength(2)
  expect(tops[1]).toBe(tops[0])
})

// An archive page adds the current-page dot, which makes the row its widest.
for (const path of ['/en', '/ko', '/en/session', '/ko/session']) {
  test(`the desktop header keeps one line at 768px on ${path}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto(path, { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)

    const layout = await page.locator('.site-header-bar').evaluate((bar) => {
      const box = bar.getBoundingClientRect()
      const items = [...bar.querySelectorAll('a, .locale-switch')].filter(
        (item) => item.getClientRects().length > 0
      )
      return {
        overflow: bar.scrollWidth - bar.clientWidth,
        outside: items.filter((item) => {
          const { left, right } = item.getBoundingClientRect()
          return left < box.left || right > box.right
        }).length,
        // A label that wraps makes its link taller than one 44px row.
        tallest: Math.max(
          ...[...bar.querySelectorAll('nav a')].map(
            (link) => link.getBoundingClientRect().height
          )
        ),
      }
    })
    expect(layout.overflow).toBeLessThanOrEqual(0)
    expect(layout.outside).toBe(0)
    expect(layout.tallest).toBeLessThanOrEqual(45)
  })
}

test('decorative hover morphs stay still under reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/en', { waitUntil: 'load' })

  // Hover, jump any running transition to its end, then read the result.
  const settledHoverStyle = async (selector: string) => {
    const element = page.locator(selector)
    await element.hover()
    return element.evaluate((node) => {
      node.getAnimations().forEach((animation) => animation.finish())
      return {
        hovered: node.matches(':hover'),
        roundness: getComputedStyle(node).fontVariationSettings,
      }
    })
  }

  expect(await settledHoverStyle('.site-footer-wordmark')).toEqual({
    hovered: true,
    roundness: '"ROND" 0',
  })
})

test('root 404 page fits a 320px screen without sideways scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const response = await page.goto('/en/this-route-does-not-exist', {
    waitUntil: 'load',
  })

  expect(response?.status()).toBe(404)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('404')
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    )
  ).toBe(0)
})

test('long-form prose takes its colours from the site scheme', async ({
  page,
}) => {
  // Tailwind's typography plugin sets its own palette; the scheme tokens
  // (--s-fg-muted body, --s-fg headings) must win on every prose surface.
  const seeded = await readSeededData()
  for (const path of [
    '/en/privacy-policy',
    `/en/session/${seeded.generationName}/${seeded.sessionId}`,
  ]) {
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    const prose = page.locator('.site-prose').first()
    await expect(prose).toBeVisible()
    expect(
      await prose.evaluate((element) => {
        // Resolve the variables to colours (the build minifies hex values).
        const probe = document.createElement('span')
        element.append(probe)
        const resolve = (name: string) => {
          probe.style.color = `var(${name})`
          return getComputedStyle(probe).color
        }
        const colours = [
          resolve('--tw-prose-body'),
          resolve('--tw-prose-headings'),
        ]
        probe.remove()
        return colours
      }),
      path
    ).toEqual(['rgb(85, 85, 85)', 'rgb(30, 30, 30)'])
  }
})

test('overscroll shows the stage while pages stay on paper', async ({
  page,
}) => {
  await page.goto('/en/session', { waitUntil: 'domcontentloaded' })

  expect(
    await page.evaluate(() => [
      getComputedStyle(document.documentElement).backgroundColor,
      getComputedStyle(document.body).backgroundColor,
    ])
  ).toEqual(['rgb(30, 30, 30)', 'rgb(240, 240, 240)'])
})

test('the footer wordmark fits a 320px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/en', { waitUntil: 'load' })
  const wordmark = page.locator('.site-footer-wordmark')

  expect(
    await wordmark.evaluate(
      (element) => element.scrollWidth <= element.clientWidth
    )
  ).toBe(true)
})

test('public pages leave admin-only boundaries out of their scripts', async ({
  page,
}) => {
  // Only admin pages can be forbidden; a root forbidden.tsx put the admin
  // sign-out button's client code on every public page.
  const bodies: Promise<string>[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') {
      bodies.push(response.text().catch(() => ''))
    }
  })
  await page.goto('/en', { waitUntil: 'networkidle' })
  const scripts = await Promise.all(bodies)

  expect(scripts.length).toBeGreaterThan(0)
  for (const script of scripts) expect(script).not.toContain('Sign Out')
})
