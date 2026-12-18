/**
 * STUDIO-6 · item 1 — the approved brand mark, signed out and signed in.
 *
 * What the owner photographed: the sign-in screen with a mark that looked broken, the product
 * calling itself "RankMadar Engine", and internal routes opened directly (or reloaded) with no
 * logo at all.
 *
 * The assertions below fail if any of that comes back:
 *   · exactly one lockup on the sign-in screen, the approved file, and its real natural size;
 *   · the approved attribution as text, not only as an `alt` attribute;
 *   · the old name nowhere in the rendered document;
 *   · in the app shell, the mark is in the *header* on every internal route, on a direct
 *     navigation and after a hard reload, at 1440 and at 390 (where the sidebar is a closed sheet).
 */
import fs from 'node:fs'
import { expect, test } from '@playwright/test'
import { app, loginViaApi, setCookie, shot } from './lib/env'

const LOCKUP = '/admin/app/brand/rankmadar-logo-720.png'
const EMBLEM = '/admin/app/brand/rankmadar-emblem-96.png'

test.describe('brand · signed out', () => {
  test('the sign-in screen shows the approved lockup once, with its attribution', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await expect(page.getByTestId('sign-in-form')).toBeVisible()

    const lockups = page.getByTestId('brand-lockup')
    await expect(lockups, 'one lockup, not a gallery of stand-ins').toHaveCount(1)
    await expect(lockups).toHaveAttribute('src', LOCKUP)
    await expect(lockups).toHaveAttribute('alt', /RankMadar — by Eng\. Islam Khaled|RankMadar — تطوير/)

    // the file really is the approved 720×405 lockup and the browser decoded it
    const painted = await lockups.evaluate((img: HTMLImageElement) => ({
      natural: [img.naturalWidth, img.naturalHeight],
      complete: img.complete,
      width: Math.round(img.getBoundingClientRect().width),
      height: Math.round(img.getBoundingClientRect().height),
    }))
    expect(painted.complete, 'the mark must finish loading, not sit as a broken image').toBe(true)
    expect(painted.natural).toEqual([720, 405])
    expect(painted.width).toBeGreaterThan(120)
    // the aspect ratio of the artwork is preserved (no stretch, no crop)
    expect(Math.abs(painted.width / painted.height - 720 / 405)).toBeLessThan(0.02)

    // the attribution is readable text, not just metadata
    await expect(page.getByTestId('brand-attribution')).toContainText('RankMadar —')

    // the approved name, and nothing that calls the product an "engine"
    await expect(page.locator('body')).not.toContainText('RankMadar Engine')

    // the asset itself answers with an image
    const res = await page.context().request.get(LOCKUP)
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toContain('image/png')

    await shot(page, 'studio6-signin-brand', testInfo)
  })

  test('an Arabic sign-in screen announces the attribution in Arabic', async ({ page }) => {
    await page.goto(app('/sign-in'))
    await setCookie(page, 'lang', 'ar')
    await page.reload()
    await expect(page.getByTestId('brand-attribution')).toContainText('إسلام خالد')
  })
})

test.describe('brand · signed in shell', () => {
  const ROUTES = ['/images', '/settings', '/revisions']

  test('every internal route carries the mark on a direct navigation and after a reload', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await loginViaApi(page)

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      for (const route of ROUTES) {
        for (const reload of [false, true]) {
          await page.goto(app(route))
          await expect(page.getByTestId('shell-brand')).toBeVisible()
          if (reload) {
            await page.reload()
            await expect(page.getByTestId('shell-brand')).toBeVisible()
          }

          const mark = page.getByTestId('shell-brand').locator('img')
          await expect(mark, route + (reload ? ' after reload' : ' direct') + ' at ' + width).toHaveAttribute('src', EMBLEM)
          const box = await mark.evaluate((img: HTMLImageElement) => ({
            natural: [img.naturalWidth, img.naturalHeight],
            complete: img.complete,
            painted: [Math.round(img.getBoundingClientRect().width), Math.round(img.getBoundingClientRect().height)],
          }))
          expect(box.complete).toBe(true)
          expect(box.natural).toEqual([96, 96])
          expect(box.painted[0], 'the mark must occupy space, not be a zero-size image').toBeGreaterThanOrEqual(24)

          // the mark lives in the header, so it cannot depend on the sidebar being painted
          const inHeader = await page.getByTestId('shell-brand').evaluate((el) => !!el.closest('header'))
          expect(inHeader, 'the mark belongs to the shell header').toBe(true)

          // and the old name is gone from the shell as well
          await expect(page.locator('body')).not.toContainText('RankMadar Engine')

          if (width === 390 && !reload) await shot(page, 'studio6-shell-brand-390-' + route.replace(/\//g, ''), testInfo)
        }
      }
    }
  })

  test('the mark survives a collapsed sidebar (the state the owner had saved)', async ({ page }, testInfo) => {
    await page.goto(app('/sign-in'))
    await setCookie(page, 'sidebar_state', 'false')
    await loginViaApi(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(app('/images'))

    const mark = page.getByTestId('shell-brand').locator('img')
    await expect(mark).toBeVisible()
    const painted = await mark.evaluate((img: HTMLImageElement) => Math.round(img.getBoundingClientRect().width))
    expect(painted).toBeGreaterThanOrEqual(24)

    // the sidebar really is collapsed, which is what used to remove the only mark on the page
    const sidebar = page.locator('[data-slot="sidebar"][data-state]').first()
    if (await sidebar.count()) {
      expect(await sidebar.getAttribute('data-state')).toBe('collapsed')
    }
    await shot(page, 'studio6-shell-brand-collapsed', testInfo)
  })
})

test('the approved artwork is inside the bundle, not only in the source tree', () => {
  // a build that forgets `public/brand/` would leave the img 404ing in production while passing
  // every source-level review
  const dist = './dist/brand'
  for (const file of ['rankmadar-logo-720.png', 'rankmadar-emblem-96.png']) {
    expect(fs.existsSync(dist + '/' + file), 'dist/brand/' + file + ' must be shipped').toBe(true)
  }
})
