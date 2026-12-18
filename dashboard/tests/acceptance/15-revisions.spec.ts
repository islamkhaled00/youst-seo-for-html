/**
 * STUDIO-6 · item 6 — the revisions empty state appeared more than once.
 *
 * The cause was structural: the section heading printed `rev.none` when no page was selected, and
 * the panel inside the same section printed it again with its body text underneath. Two identical
 * sentences, in one viewport, and no way forward from either.
 *
 * It is now one message with one action, and the diagnostic material (endpoint paths, raw ids) sits
 * in a native `<details>` that is closed by default — so reading the screen never turns into reading
 * a stack trace, and an operator can still get to it in one click.
 */
import { expect, test } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a
const NONE = 'No revision in the last window'

/** How many *leaf* elements print this exact sentence. A duplicated heading is a leaf too. */
async function leafCount(page: import('@playwright/test').Page, text: string) {
  return page.evaluate((wanted) => {
    return Array.from(document.querySelectorAll('p, h1, h2, h3, h4, span, div'))
      .filter((el) => el.children.length === 0 && (el.textContent || '').trim() === wanted).length
  }, text)
}

test.describe('revisions · the empty state', () => {
  test('the message is printed once, with one action, and the ids stay folded away', async ({ page }, testInfo) => {
    await page.goto(app('/'))
    await setCookie(page, 'rankmadar.site', A.id)
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/revisions'))

    const empty = page.getByTestId('revisions-empty')
    await expect(empty).toBeVisible()
    await expect(empty, 'one empty message').toContainText(NONE)

    // exactly one occurrence of the sentence anywhere on the screen
    expect(await leafCount(page, NONE), 'the message used to appear twice: as the heading and as the panel').toBe(1)

    // one action, and it goes somewhere useful
    const action = page.getByTestId('revisions-empty-action')
    await expect(action).toHaveCount(1)
    await expect(action).toBeVisible()
    await action.click()
    await expect(page).toHaveURL(new RegExp(app('/pages')))
    await page.goBack()

    // the diagnostics are folded, and they carry the endpoints rather than the body
    const diagnostics = page.getByTestId('revisions-diagnostics')
    await expect(diagnostics).toBeVisible()
    expect(await diagnostics.getAttribute('open'), 'closed by default').toBeNull()
    const visibleText = await page.locator('main').innerText()
    expect(visibleText, 'no endpoint belongs in the reading surface').not.toContain('/api/')
    expect(visibleText).not.toContain('GET')

    await diagnostics.locator('summary').click()
    expect(await diagnostics.getAttribute('open'), 'one click opens it').not.toBeNull()
    await expect(diagnostics).toContainText('/api/v1/websites/')
    await expect(diagnostics).toContainText('/api/admin/sites/')
    await shot(page, 'studio6-revisions-empty', testInfo, { fullPage: true })
  })

  test('an Arabic revisions screen says it once too', async ({ page }) => {
    await page.goto(app('/'))
    await setCookie(page, 'rankmadar.site', A.id)
    await setCookie(page, 'lang', 'ar')
    await page.goto(app('/revisions'))
    await expect(page.getByTestId('revisions-empty')).toBeVisible()
    const arabic = 'لا توجد مراجعات في الفترة الأخيرة'
    expect(await leafCount(page, arabic)).toBe(1)
    await expect(page.getByTestId('revisions-diagnostics').locator('summary')).toContainText('تفاصيل تشخيصية')
  })

  test('with a page selected the list owns the screen and the summary stays a summary', async ({ page }, testInfo) => {
    await page.goto(app('/'))
    await setCookie(page, 'rankmadar.site', A.id)
    await setCookie(page, 'lang', 'en')

    // the site's first page, from the API the screen itself reads
    const pages = (await (await page.context().request.get('/api/v1/websites/' + A.id + '/pages?limit=5')).json()) as {
      rows: { id: string; url: string | null }[]
    }
    expect(pages.rows.length).toBeGreaterThan(0)
    const first = pages.rows[0]

    await page.goto(app('/revisions?page=' + encodeURIComponent(first.id)))
    await expect(page.getByTestId('revisions-summary')).toBeVisible()
    // one heading for the list, and the empty message (if any) only from the panel — never twice
    const listed = page.getByText('Revisions of the selected page')
    await expect(listed).toHaveCount(1)
    expect(await leafCount(page, NONE)).toBeLessThanOrEqual(1)
    await shot(page, 'studio6-revisions-page', testInfo, { fullPage: true })
  })
})
