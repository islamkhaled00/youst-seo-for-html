/**
 * Entry into the Content Studio from the pages list — the whole journey, without a typed URL.
 *
 * The other studio spec (`09-studio.spec.ts`) enters with `page.goto(app('/studio/...'))` and a
 * cookie it obtained from the API. That proves the *screen*; it cannot prove the screen is
 * *reachable*. A studio that only opens when a test types its address is a screen behind a URL,
 * not a feature of the product. This spec therefore starts as an anonymous visitor:
 *
 *   anonymous → /admin/app/pages → guard → real sign-in form (click, type, submit)
 *             → back on the pages list → click «تحرير» on the first row → the studio
 *
 * No cookie is injected here and no credentials are written down: the account comes from the
 * disposable environment `global-setup.ts` provisioned (`state().users.owner`).
 */
import { expect, test, type Page } from '@playwright/test'
import { app, direction, setCookie, shot, state } from './lib/env'

/** No storageState on purpose: the session has to be obtained the way a person obtains it. */
test.use({ storageState: { cookies: [], origins: [] } })

/**
 * Anonymous → sign-in form → pages list, by hand.
 *
 * `pressSequentially` types the characters one by one so the form's react-hook-form state is fed
 * by real input events, and the submit is a click on the product's own button — the same path a
 * reader takes. The guard's `redirect` parameter is what brings the browser back to the list.
 */
async function signInThroughTheForm(page: Page, lang: 'ar' | 'en' = 'ar') {
  const owner = state().users.owner
  await setCookie(page, 'lang', lang)

  // the guard sends an anonymous visitor to the real screen, remembering where they were going
  await page.goto(app('/pages'))
  await expect(page).toHaveURL(/\/sign-in/)
  expect(new URL(page.url()).searchParams.get('redirect')).toContain('/pages')
  await expect(page.getByTestId('sign-in-form')).toBeVisible()

  await page.getByTestId('sign-in-email').click()
  await page.getByTestId('sign-in-email').pressSequentially(owner.email)
  await page.getByTestId('sign-in-password').click()
  await page.getByTestId('sign-in-password').pressSequentially(owner.password)
  await page.getByTestId('sign-in-submit').click()

  // back on the list the visitor asked for, with the product's own data in it
  await expect(page).toHaveURL(/\/pages/)
  await expect(page.getByTestId('app-sidebar')).toBeVisible()
  await expect(page.getByTestId('page-row-link').first()).toBeVisible()
}

/** The row-level heights, in CSS pixels — used to prove the action does not grow the row. */
async function rowHeights(page: Page) {
  return page
    .locator('tbody tr')
    .evaluateAll((trs) => trs.map((tr) => Math.round(tr.getBoundingClientRect().height)))
}

test.describe('studio entry from the pages list', () => {
  test('every row carries a «تحرير» action that points at the studio, and the row keeps its height', async ({
    page,
  }, testInfo) => {
    await signInThroughTheForm(page, 'ar')

    const firstTitle = page.getByTestId('page-row-link').first()
    const firstEdit = page.getByTestId('page-row-edit').first()
    const title = (await firstTitle.innerText()).trim()

    // RTL: the row is read right-to-left, so the action sits at the inline end (the left side)
    const ar = await direction(page)
    expect(ar.lang).toBe('ar')
    expect(ar.attr).toBe('rtl')

    await expect(firstEdit).toBeVisible()
    await expect(firstEdit).toContainText('تحرير')
    // the visible label alone («تحرير») does not say which page it edits
    const label = await firstEdit.getAttribute('aria-label')
    expect(label).toContain(title)
    await expect(firstEdit).toHaveAccessibleName(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

    // the two destinations are different on purpose: record vs studio
    const editHref = (await firstEdit.getAttribute('href')) || ''
    const titleHref = (await firstTitle.getAttribute('href')) || ''
    expect(editHref).toMatch(/\/studio\/[^/]+\/[^/]+$/)
    expect(titleHref).toMatch(/\/pages\/[^/?]+/)
    expect(editHref).not.toBe(titleHref)

    const editBox = (await firstEdit.boundingBox())!
    const titleBox = (await firstTitle.boundingBox())!
    expect(editBox.x, 'in RTL the row action is on the left of the title').toBeLessThan(titleBox.x)

    await shot(page, '22-pages-list-edit-action-ar', testInfo)

    // every row is the same height …
    const heights = await rowHeights(page)
    expect(heights.length).toBeGreaterThan(1)
    expect(new Set(heights).size, 'rows must not have ragged heights: ' + heights.join(',')).toBe(1)

    // … and hiding the action cell does not change it: the action adds no height of its own.
    await page.locator('tbody tr').evaluateAll((trs) => {
      for (const tr of trs) {
        const cell = tr.lastElementChild as HTMLElement | null
        if (cell) cell.style.visibility = 'hidden'
      }
    })
    const withoutAction = await rowHeights(page)
    expect(withoutAction).toEqual(heights)
    await page.locator('tbody tr').evaluateAll((trs) => {
      for (const tr of trs) {
        const cell = tr.lastElementChild as HTMLElement | null
        if (cell) cell.style.visibility = ''
      }
    })

    // the same screen in English is LTR and the action mirrors to the inline end (the right side)
    await setCookie(page, 'lang', 'en')
    await page.reload()
    await expect(page.getByTestId('page-row-edit').first()).toContainText('Edit')

    const en = await direction(page)
    expect(en.lang).toBe('en')
    expect(en.attr).toBe('ltr')
    const enEdit = (await page.getByTestId('page-row-edit').first().boundingBox())!
    const enTitle = (await page.getByTestId('page-row-link').first().boundingBox())!
    expect(enEdit.x, 'in LTR the row action is on the right of the title').toBeGreaterThan(enTitle.x)
    expect((await rowHeights(page)).join(',')).toBe(heights.join(','))

    await shot(page, '23-pages-list-edit-action-en', testInfo)
  })

  test('clicking «تحرير» on the first row opens the Content Studio for that page', async ({
    page,
  }, testInfo) => {
    await signInThroughTheForm(page, 'ar')

    const title = (await page.getByTestId('page-row-link').first().innerText()).trim()
    const edit = page.getByTestId('page-row-edit').first()
    const href = (await edit.getAttribute('href'))!

    await edit.click()

    // the click landed on the route the row offered — nothing was typed, nothing was pushed
    await expect(page).toHaveURL(new RegExp(href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'))
    await expect(page.getByTestId('studio-screen')).toBeVisible()

    // the studio really rendered: the Tiptap document, the inspector and the page it opened
    await expect(page.locator('.tiptap')).toBeVisible()
    await expect(page.getByTestId('studio-inspector')).toBeVisible()
    await expect(page.getByTestId('studio-header')).toContainText(title)
    await expect(page.getByTestId('studio-save-state')).toBeVisible()

    // and the studio can go back to the record the list links to, not to a test-built URL
    const back = page.getByTestId('studio-header').getByRole('link').first()
    expect(await back.getAttribute('href')).toMatch(/\/pages\/[^/]+\?site=/)

    await shot(page, '24-studio-entered-from-pages-list', testInfo)
  })

  test('the row action is reachable with the keyboard and Enter opens the studio', async ({ page }) => {
    await signInThroughTheForm(page, 'en')

    const edit = page.getByTestId('page-row-edit').first()
    const href = (await edit.getAttribute('href'))!
    await expect(edit).toContainText('Edit')
    // the accessible name carries the page title in English too
    expect(await edit.getAttribute('aria-label')).toMatch(/Edit .+ in the Content Studio/)

    // Tab from the filter box: the first row's title link, then its action
    await page.getByTestId('pages-filter').focus()
    let steps = 0
    while (steps < 6) {
      await page.keyboard.press('Tab')
      steps += 1
      if (await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'page-row-edit')) break
    }
    expect(steps, 'the row action must be in the tab order after the filter box').toBeLessThan(6)
    await expect(edit).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'))
    await expect(page.getByTestId('studio-screen')).toBeVisible()
    await expect(page.locator('.tiptap')).toBeVisible()
    await expect(page.getByTestId('studio-inspector')).toBeVisible()
  })
})
