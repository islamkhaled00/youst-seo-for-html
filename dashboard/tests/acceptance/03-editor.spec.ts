/**
 * The SEO editor (the product's own /editor surface, opened with the dashboard's site/page context).
 *
 * Everything asserted here is computed by the server's analysis endpoint and rendered by the
 * editor: scores, the per-keyphrase results, the synonym chips, the title/description counters and
 * the H1 verdict. The H1 verdicts are checked against two real pages: one whose HTML has an <h1>
 * and one whose HTML has none (the fixture is derived from the first by removing the <h1>).
 */
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { DATA_DIR, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const SITE = state().sites.a.id

async function openEditor(page: Page, pageId: string, lang: 'ar' | 'en' = 'ar') {
  // NOT /admin/app/editor: the standalone product editor is served at the origin's own /editor
  // (the SPA's /editor screen is the dashboard entry point that links here).
  await page.goto(`/editor?site=${SITE}&page=${pageId}&lang=${lang}`)
  await expect(page.locator('#ye-fields')).toBeVisible()
  await expect.poll(async () => page.locator('[data-score="seo"] .ye-n').innerText(), { timeout: 20_000 }).toMatch(/\d+/)
}

async function save(page: Page) {
  await page.locator('[data-action="save"]').click()
  await expect(page.locator('[data-el="save-state"]')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 })
}

async function recordOf(page: Page, pageId: string) {
  const res = await page.context().request.get(`/api/v1/websites/${SITE}/pages/${pageId}`)
  expect(res.status()).toBe(200)
  return (await res.json()) as { record: { title: string; description: string; version: number } }
}

/** What the store holds on disk (the dashboard writes the product's JSON store, not the HTML). */
function storedOnDisk(pageId: string) {
  const file = path.join(DATA_DIR, 'seo', 'rankmadar-seo.json')
  const store = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    pages: Record<string, { title: string | null; description: string | null }>
  }
  return store.pages[pageId]
}

test.describe('editor: keyphrases, synonyms, scores, H1, counters', () => {
  test('scores, multiple keyphrases and synonym chips are real analysis output', async ({ page }, testInfo) => {
    const pageId = state().pages.h1.id
    await openEditor(page, pageId)

    // SEO and readability scores, with the component that produced them
    const seo = Number(await page.locator('[data-score="seo"] .ye-n').innerText())
    const readability = Number(await page.locator('[data-score="readability"] .ye-n').innerText())
    expect(seo).toBeGreaterThan(0)
    expect(seo).toBeLessThanOrEqual(100)
    expect(readability).toBeGreaterThan(0)
    expect(readability).toBeLessThanOrEqual(100)
    await expect(page.locator('[data-score="seo"] .ye-score-src')).toContainText(/rust/)

    // the primary keyphrase came from the store, not from a default
    await expect(page.locator('#ye-keyphrase')).toHaveValue(/مصنع النيل/)

    const before = await page.locator('#ye-kpresults [data-kp]').count()
    await page.locator('[data-action="add-keyphrase"]').click()
    await page.locator('[data-kp-field="phrase"][data-kpi="0"]').fill('بلاستيك معاد تدويره')
    await expect
      .poll(async () => page.locator('#ye-kpresults [data-kp]').count(), { timeout: 20_000 })
      .toBeGreaterThan(before)
    await expect(page.locator('#ye-kpresults [data-kp="بلاستيك معاد تدويره"]')).toBeVisible()

    // a synonym chip is added, then removed by its own control
    await page.locator('[data-kp-syn="0"]').fill('recycled plastic')
    await page.locator('[data-action="add-syn"][data-kpi="0"]').click()
    const chip = page.locator('.ye-chip', { hasText: 'recycled plastic' })
    await expect(chip).toBeVisible()
    await shot(page, '14-editor-keyphrases', testInfo)

    await page.locator('.ye-chip-x[data-kpi="0"][data-si="0"]').click()
    await expect(chip).toHaveCount(0)

    // the title and description counters carry the product's own limits (65 chars / 600px, 160)
    await expect(page.locator('[data-el="title-meters"]')).toContainText(/\/ 65/)
    await expect(page.locator('[data-el="desc-meters"]')).toContainText(/\/ 160/)
    expect(seo).toBeGreaterThan(0) // keeps the number used after the awaits above
  })

  test('H1 detection is good where the file has an h1 and warns where it has none', async ({ page }, testInfo) => {
    await openEditor(page, state().pages.h1.id)
    const good = page.locator('[data-assessment="h1"]')
    await expect(good).toHaveAttribute('data-state', 'good')
    await expect(good).toContainText(/H1/)
    await shot(page, '15-editor-h1-good', testInfo)

    await openEditor(page, state().pages.noH1.id)
    const missing = page.locator('[data-assessment="h1"]')
    await expect(missing).toHaveAttribute('data-state', /missing|bad/)
    await expect(missing).toHaveAttribute('data-rating', 'bad')
    await expect(missing).toContainText(/H1/)
    await shot(page, '16-editor-h1-missing', testInfo)
  })

  test('a save persists through the API, survives a reload, and changes the store on disk', async ({ page }, testInfo) => {
    const pageId = state().pages.h1.id
    await openEditor(page, pageId)
    const before = await recordOf(page, pageId)

    const nextTitle = 'من نحن — مصنع النيل للبلاستيك (اختبار القبول)'
    const nextDescription =
      'وصف محفوظ من جلسة اختبار القبول: تعرف على تاريخ مصنع النيل للبلاستيك وفريقه وقدرات التصنيع في مصر.'

    await page.locator('#ye-title').fill(nextTitle)
    await page.locator('#ye-description').fill(nextDescription)
    await expect(page.locator('[data-el="save-state"]')).toHaveAttribute('data-state', 'dirty')
    await save(page)

    // the API is the source of truth, and the version moved forward
    const after = await recordOf(page, pageId)
    expect(after.record.title).toBe(nextTitle)
    expect(after.record.description).toBe(nextDescription)
    expect(after.record.version).toBeGreaterThan(before.record.version)

    // the store file on disk holds the saved values (this is where the dashboard's save lands)
    const disk = storedOnDisk(pageId)
    expect(disk.title).toBe(nextTitle)
    expect(disk.description).toBe(nextDescription)

    // a reload of the editor shows the saved values, not the pre-save ones
    await page.reload()
    await expect(page.locator('#ye-title')).toHaveValue(nextTitle)
    await expect(page.locator('#ye-description')).toHaveValue(nextDescription)
    await expect(page.locator('[data-el="save-state"]')).toHaveAttribute('data-state', 'saved')
    await shot(page, '17-editor-saved-reloaded', testInfo)
  })

  test('revision restoration brings back the earlier values', async ({ page }, testInfo) => {
    const pageId = state().pages.h1.id
    await openEditor(page, pageId)
    const earlier = await recordOf(page, pageId)

    // a new title creates the revision we will restore from
    const laterTitle = 'عنوان أحدث من اختبار القبول'
    await page.locator('#ye-title').fill(laterTitle)
    await save(page)
    expect((await recordOf(page, pageId)).record.title).toBe(laterTitle)

    // the revision that produced the earlier title exists as a real history row
    const revisions = await page.context().request.get(`/api/v1/websites/${SITE}/pages/${pageId}/revisions`)
    const rows = ((await revisions.json()) as { rows: { id: string; next?: { title?: string } }[] }).rows
    const target = rows.find((r) => r.next && r.next.title === earlier.record.title)
    expect(target, 'the save that produced the earlier title must be in the history').toBeTruthy()

    // restore it through the editor's own revisions dialog
    await page.locator('[data-action="open-revs"]').click()
    await expect(page.locator('[data-modal="revisions"]')).toBeVisible()
    await shot(page, '18-editor-revisions', testInfo)
    await page.locator(`[data-rev="${target!.id}"] [data-action="rollback"]`).click()
    await page.locator('[data-modal="rollback"] [data-modal-confirm]').click()

    await expect(page.locator('#ye-title')).toHaveValue(earlier.record.title, { timeout: 20_000 })
    const restored = await recordOf(page, pageId)
    expect(restored.record.title).toBe(earlier.record.title)
    expect(storedOnDisk(pageId).title).toBe(earlier.record.title)
    await shot(page, '19-editor-rollback-restored', testInfo)
  })

  test('the editor is also readable left-to-right in English', async ({ page }, testInfo) => {
    await openEditor(page, state().pages.products.id, 'en')
    const dir = await page.evaluate(() => ({
      attr: document.documentElement.getAttribute('dir'),
      lang: document.documentElement.lang,
    }))
    expect(dir.attr).toBe('ltr')
    expect(dir.lang).toBe('en')
    await expect(page.locator('#ye-fields-title')).toHaveText(/Edit SEO metadata/i)
    await expect(page.locator('label[for="ye-keyphrase"]')).toContainText(/Primary keyphrase/i)
    await shot(page, '20-editor-en-ltr', testInfo)
  })
})
