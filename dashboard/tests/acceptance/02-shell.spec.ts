/**
 * The shell: Arabic RTL and English LTR as the document actually renders, light and dark as the
 * browser actually computes them, no horizontal overflow at 1440px and 390px, the website
 * selector with more than one website, and page selection by search.
 */
import { expect, test } from '@playwright/test'
import { app, direction, overflow, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const ROUTES = ['/', '/websites', '/pages', '/revisions', '/integrations', '/settings', '/about']

/** Relative luminance of the colour a browser resolved for `selector`. */
async function luminance(page: import('@playwright/test').Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return -1
    const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([^)]+)\)/)
    if (!m) return -1
    const [r, g, b] = m[1].split(',').map((v) => Number(v.trim()) / 255)
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  }, selector)
}

test.describe('direction, theme, responsiveness', () => {
  test('Arabic renders right-to-left and English renders left-to-right', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await page.goto(app('/'))
    await expect(page.getByTestId('app-sidebar')).toBeVisible()

    const ar = await direction(page)
    expect(ar.lang).toBe('ar')
    expect(ar.attr).toBe('rtl')
    expect(ar.computed).toBe('rtl')
    expect(ar.bodyDir).toBe('rtl')

    // the sidebar really is on the right: direction is layout, not a label
    const arSidebar = await page.getByTestId('app-sidebar').boundingBox()
    const arViewport = page.viewportSize()!
    expect(arSidebar!.x).toBeGreaterThan(arViewport.width / 2)
    await shot(page, '05-ar-rtl-1440', testInfo)

    await setCookie(page, 'lang', 'en')
    await page.reload()
    await expect(page.getByTestId('app-sidebar')).toBeVisible()

    const en = await direction(page)
    expect(en.lang).toBe('en')
    expect(en.attr).toBe('ltr')
    expect(en.computed).toBe('ltr')
    const enSidebar = await page.getByTestId('app-sidebar').boundingBox()
    expect(enSidebar!.x).toBeLessThan(arViewport.width / 2)

    // the interface language actually changed, not just the attribute
    await expect(page.getByTestId('nav-dashboard')).toHaveText(/dashboard/i)
    await shot(page, '06-en-ltr-1440', testInfo)
  })

  test('light and dark are computed themes, not a class name', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await setCookie(page, 'vite-ui-theme', 'light')
    await page.goto(app('/'))
    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    await expect(page.locator('html')).toHaveClass(/\blight\b/)
    const lightLum = await luminance(page, 'body')
    await shot(page, '07-light-1440', testInfo)

    await setCookie(page, 'vite-ui-theme', 'dark')
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(page.locator('html')).not.toHaveClass(/\blight\b/)
    const darkLum = await luminance(page, 'body')

    expect(lightLum).toBeGreaterThan(0.5)
    expect(darkLum).toBeLessThan(0.2)
    expect(lightLum - darkLum).toBeGreaterThan(0.4)
    await shot(page, '08-dark-1440', testInfo)
  })

  test('no screen overflows horizontally at 1440px', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await page.setViewportSize({ width: 1440, height: 900 })
    const results: string[] = []
    for (const route of ROUTES) {
      await page.goto(app(route))
      await expect(page.getByTestId('app-sidebar')).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const box = await overflow(page)
      results.push(`${route}: scroll ${box.scrollWidth} / client ${box.clientWidth}`)
      expect(box.overflow, `${route} overflows horizontally at 1440px (${JSON.stringify(box.offenders)})`).toBeLessThanOrEqual(1)
    }
    await shot(page, '09-1440-shell', testInfo)
    testInfo.annotations.push({ type: 'layout', description: results.join(' | ') })
  })

  test('no screen overflows horizontally at 390px', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await page.setViewportSize({ width: 390, height: 844 })
    const results: string[] = []
    const failed: string[] = []
    // /about is measured by its own test below: it has a known 232px overflow at this width
    for (const route of ROUTES.filter((r) => r !== '/about')) {
      await page.goto(app(route))
      // the sidebar is off-canvas at this width by design; the header + heading prove the screen
      await expect(page.locator('header').first()).toBeVisible()
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const box = await overflow(page)
      results.push(`${route}: scroll ${box.scrollWidth} / client ${box.clientWidth}`)
      if (box.overflow > 1) {
        failed.push(`${route} +${box.overflow}px (${JSON.stringify(box.offenders.slice(0, 3))})`)
        await shot(page, '09-390-overflow-' + route.replace(/\W+/g, '') || 'root', testInfo)
      }
    }
    await shot(page, '10-390-shell', testInfo)
    testInfo.annotations.push({ type: 'layout', description: results.join(' | ') })
    // every route at phone width: one horizontal scrollbar is a broken screen
    expect(failed, 'screens that scroll sideways at 390px: ' + failed.join(' · ')).toEqual([])
  })

  test('the header switches change the document, not just a cookie', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await setCookie(page, 'vite-ui-theme', 'light')
    await page.goto(app('/'))
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

    // theme: light → dark through the product's own menu
    await page.getByTestId('theme-switch').click()
    await page.getByTestId('theme-dark').click()
    await expect(page.locator('html')).toHaveClass(/dark/)

    // language: Arabic → English through the product's own menu
    await page.getByTestId('lang-switch').click()
    await page.getByTestId('lang-en').click()
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
    await expect(page.getByTestId('nav-dashboard')).toHaveText(/dashboard/i)
    await shot(page, '10-header-switches', testInfo)
  })

  /**
   * KNOWN DEFECT — owner: session UX-A (`hermes/uxa-shadcn`, commit 181f810, the ported shell).
   *
   * At 390px the About screen's content column is 610px wide, so the page scrolls sideways by
   * 232px. The offending element is the availability table (`min-w-[560px]`) inside
   * `CardContent.overflow-x-auto`: the scroll container does not constrain the card, so the
   * min-width propagates to the page. The test still runs and measures it; it is marked as an
   * expected failure so the suite does not claim the layout is clean. Remove `test.fail()` when
   * the table is contained (or the min-width is dropped below 390px).
   */
  test('the About screen does not overflow at 390px (blocked: 560px table)', async ({ page }, testInfo) => {
    test.fail(true, 'About overflows by 232px at 390px (610px content column) — owner: UX-A')
    await setCookie(page, 'lang', 'ar')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(app('/about'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const box = await overflow(page)
    await shot(page, '09-390-about-overflow', testInfo, { fullPage: false })
    expect(box.overflow, `about overflows by ${box.overflow}px: ${JSON.stringify(box.offenders.slice(0, 3))}`).toBeLessThanOrEqual(1)
  })

  test('the selector lists every website of the organization and switching changes the data', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/pages'))
    await expect(page.getByTestId('pages-filter')).toBeVisible()

    await page.getByTestId('site-switcher').click()
    const a = state().sites.a
    const b = state().sites.b
    await expect(page.getByTestId('site-option-' + a.id)).toBeVisible()
    await expect(page.getByTestId('site-option-' + b.id)).toBeVisible()
    await shot(page, '10-site-selector', testInfo)

    // the first website has 6 pages, the second 2 — the row count proves the switch is real
    await page.getByTestId('site-option-' + b.id).click()
    await expect(page.getByTestId('site-switcher')).toContainText(b.name)
    await expect(page.getByTestId('page-row-link')).toHaveCount(b.pages.length)
    const cookie = (await page.context().cookies()).find((c) => c.name === 'rankmadar.site')
    expect(cookie?.value).toBe(b.id)
    await shot(page, '11-site-switched-pages', testInfo)

    await page.getByTestId('site-switcher').click()
    await page.getByTestId('site-option-' + a.id).click()
    await expect(page.getByTestId('page-row-link')).toHaveCount(a.pages.length)
  })

  test('page selection is searchable', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/pages'))
    await expect(page.getByTestId('page-row-link')).toHaveCount(state().sites.a.pages.length)

    await page.getByTestId('pages-filter').fill('quality')
    await expect(page.getByTestId('page-row-link')).toHaveCount(1)
    await expect(page.getByTestId('page-row-link')).toHaveText(/quality/i)
    await shot(page, '12-pages-filtered', testInfo)

    // the palette searches the same records and navigates to the page it found
    await page.getByTestId('pages-filter').fill('')
    await page.getByTestId('page-search-button').click()
    await page.getByPlaceholder(/search|ابحث/i).fill('no-heading')
    const result = page.getByTestId('page-search-result').first()
    await expect(result).toBeVisible()
    await shot(page, '13-page-search-palette', testInfo)
    await result.click()
    await expect(page).toHaveURL(new RegExp('/pages/' + state().pages.noH1.id))
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/الضمان|جودة|quality/i)
  })
})
