/**
 * STUDIO-5 — «معاينة الصفحة» is a real, non-destructive preview of the draft.
 *
 * The journey is the reader's, not a test's: anonymous → real sign-in form → pages list → the
 * products page's «تحرير» → the studio. Then a unique sentence is typed, the preview is opened,
 * and the sentence is looked for *inside the iframe* together with the headings, image and inline
 * formatting of the real body — not merely in the editor.
 *
 * What the spec proves about safety:
 *   - the preview does not write: `GET …/content` reports the same sha256 revision before and
 *     after, and the file on disk is hashed directly (before/after) to the same hex;
 *   - the preview does not dirty the draft: the sentence is still in the editor after closing;
 *   - the caret is restored: the selection's character offset inside the editor is compared;
 *   - the preview calls no publish route: POSTs to `…/content` are counted while it is open.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

/** No storage state: the session is obtained through the product's own form. */
test.use({ storageState: { cookies: [], origins: [] } })

const PRODUCTS = state().pages.products
const SITE = state().sites.a

async function signInThroughTheForm(page: Page, lang: 'ar' | 'en') {
  const owner = state().users.owner
  await setCookie(page, 'lang', lang)
  await page.goto(app('/pages'))
  await expect(page).toHaveURL(/\/sign-in/)
  await page.getByTestId('sign-in-email').click()
  await page.getByTestId('sign-in-email').pressSequentially(owner.email)
  await page.getByTestId('sign-in-password').click()
  await page.getByTestId('sign-in-password').pressSequentially(owner.password)
  await page.getByTestId('sign-in-submit').click()
  await expect(page).toHaveURL(/\/pages/)
  await expect(page.getByTestId('page-row-link').first()).toBeVisible()
}

/** Open the products row's «تحرير» action, exactly as the pages list offers it. */
async function openProductsStudio(page: Page) {
  const rowAction = page.locator(`[data-testid="page-row-edit"][href$="/${PRODUCTS.id}"]`)
  await expect(rowAction).toBeVisible()
  await rowAction.click()
  await expect(page).toHaveURL(new RegExp('/studio/' + SITE.id + '/' + PRODUCTS.id + '$'))
  await expect(page.getByTestId('studio-screen')).toBeVisible()
  await expect(page.locator('.rm-studio-content')).toBeVisible()
  // the editor is seeded from the file's marked region, not from the record's extracted text
  await expect(page.locator('.rm-studio-content h1')).toContainText('Custom injection molding')
  await expect(page.locator('.rm-studio-content figure img')).toHaveCount(1)
  await expect(page.locator('.rm-studio-content figure figcaption')).toContainText('injection moulding line')
  await expect(page.locator('.rm-studio-content strong')).toContainText('Published from the Content Studio')
}

/**
 * The caret as a character offset from the start of the editor, so the comparison does not depend
 * on how ProseMirror splits text nodes after a focus round-trip.
 */
async function caretOffset(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('.rm-studio-content')
    const selection = window.getSelection()
    if (!root || !selection || !selection.anchorNode || !root.contains(selection.anchorNode)) return null
    const range = document.createRange()
    range.setStart(root, 0)
    range.setEnd(selection.anchorNode, selection.anchorOffset)
    return { offset: range.toString().length, collapsed: selection.isCollapsed }
  })
}

/** The file's sha256, as the API reports it: `GET …/content` returns `sha256:<hex>`. */
async function apiRevision(page: Page) {
  return page.evaluate(async (id) => {
    const response = await fetch('/api/v1/pages/' + encodeURIComponent(id) + '/content?file=products/index.html&region=main', {
      credentials: 'include',
    })
    const body = await response.json()
    return { status: response.status, revision: body.revision as string | undefined }
  }, PRODUCTS.id)
}

function diskSha() {
  const file = path.join(SITE.root, 'products', 'index.html')
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

test.describe('page preview', () => {
  test('the draft appears inside a page-shaped frame, and closing returns to the same caret without touching the file', async ({
    page,
  }, testInfo) => {
    await signInThroughTheForm(page, 'ar')
    await openProductsStudio(page)

    // the two previews are distinguishable: snippet preview vs page preview
    await expect(page.getByTestId('studio-search-appearance')).toContainText('معاينة نتيجة البحث')
    await expect(page.getByTestId('studio-preview-open')).toHaveAccessibleName('معاينة الصفحة')

    // ---- type a sentence inside the real body ------------------------------------------------
    const sentence = 'جملة المعاينة 2026'
    const editor = page.locator('.rm-studio-content')
    await editor.locator('p').nth(1).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' ' + sentence)
    await expect(editor).toContainText(sentence)
    const beforeCaret = await caretOffset(page)
    expect(beforeCaret, 'the caret is inside the editor after typing').not.toBeNull()
    expect(beforeCaret!.collapsed).toBe(true)

    // ---- the file's exact revision before the preview ----------------------------------------
    const beforeApi = await apiRevision(page)
    expect(beforeApi.status).toBe(200)
    expect(beforeApi.revision).toMatch(/^sha256:[0-9a-f]{64}$/)
    const beforeDisk = diskSha()
    expect(beforeApi.revision!.slice('sha256:'.length)).toBe(beforeDisk)

    // ---- open «معاينة الصفحة» ----------------------------------------------------------------
    let previewing = false
    let publishPosts = 0
    page.on('request', (request) => {
      if (previewing && request.method() === 'POST' && /\/api\/v1\/pages\/[^/]+\/content/.test(request.url())) publishPosts += 1
    })
    previewing = true
    await page.getByTestId('studio-preview-open').click()
    await expect(page.getByTestId('studio-preview-dialog')).toBeVisible()
    await expect(page.getByTestId('studio-preview-note')).toContainText('يُعاد بناؤه هنا')

    const frameElement = page.getByTestId('studio-preview-frame')
    await expect(frameElement).toBeVisible()
    // a sandbox with no tokens: no scripts, no same-origin access, no forms, no popups
    expect(await frameElement.getAttribute('sandbox')).toBe('')

    const frame = page.frameLocator('[data-testid="studio-preview-frame"]')
    await expect(frame.locator('body')).toContainText(sentence)
    // the real body's structure, not a text extraction
    await expect(frame.locator('h1')).toContainText('Custom injection molding for the 2027 packaging lines')
    await expect(frame.locator('strong')).toContainText('Published from the Content Studio')
    await expect(frame.locator('figure img')).toHaveCount(1)
    await expect(frame.locator('figure figcaption')).toContainText('The injection moulding line')
    await expect(frame.locator('p a')).toContainText('quality process')
    // the page frame carries the page's own direction and the site name
    await expect(frame.locator('html')).toHaveAttribute('dir', 'ltr')
    await expect(frame.locator('.rm-page-site')).toContainText('Nile Plastics')

    await shot(page, '46-studio-page-preview-ar', testInfo)

    // ---- close: same caret, same sentence, same file -----------------------------------------
    await page.getByTestId('studio-preview-close').click()
    await expect(frameElement).toHaveCount(0)
    previewing = false
    expect(publishPosts, 'the preview must not call the publish route').toBe(0)

    await expect(editor).toContainText(sentence)
    const afterCaret = await caretOffset(page)
    expect(afterCaret, 'the caret is back in the editor').not.toBeNull()
    expect(afterCaret!.offset, 'closing the preview returns the writer to the same caret').toBe(beforeCaret!.offset)
    await expect(editor).toBeFocused()

    const afterApi = await apiRevision(page)
    const afterDisk = diskSha()
    expect(afterApi.status).toBe(200)
    expect(afterApi.revision, 'the file revision is unchanged by the preview').toBe(beforeApi.revision)
    expect(afterDisk, 'the bytes on disk are unchanged by the preview').toBe(beforeDisk)

    await shot(page, '47-studio-after-preview-ar', testInfo)
  })

  test('in English the snippet preview and the page preview keep their own names', async ({ page }) => {
    await signInThroughTheForm(page, 'en')
    await openProductsStudio(page)

    await expect(page.getByTestId('studio-search-appearance')).toContainText('Search result preview')
    await expect(page.getByTestId('studio-preview-open')).toHaveAccessibleName('Page preview')
    // nothing has been typed here: the preview must not turn this clean draft dirty
    await expect(page.getByTestId('studio-save-state')).toHaveAttribute('data-state', 'idle')
    await page.getByTestId('studio-preview-open').click()
    await expect(page.getByTestId('studio-preview-dialog')).toContainText('Page preview')
    const frame = page.frameLocator('[data-testid="studio-preview-frame"]')
    await expect(frame.locator('h1')).toContainText('Custom injection molding')
    await expect(frame.locator('figure img')).toHaveCount(1)
    await page.getByTestId('studio-preview-close').click()
    await expect(page.getByTestId('studio-preview-frame')).toHaveCount(0)
    await expect(page.getByTestId('studio-save-state')).toHaveAttribute('data-state', 'idle')
  })
})
