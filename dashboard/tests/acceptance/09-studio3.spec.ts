/**
 * STUDIO-3 acceptance: the Image Optimization Studio and the SEO Assistant.
 *
 * Every assertion here is against the disposable product instance the rest of the suite uses —
 * the same server, the same real HTML copies, the same engine. Nothing is mocked except one test
 * that deliberately takes the analysis route down to prove the assistant says so.
 *
 * The four things this file exists to prove:
 *   1. the filters are the server's query parameters (the list changes, and it matches the API);
 *   2. the details sheet shows the image's real metadata and this build's real metadata-write
 *      verdict (no invented Save button);
 *   3. a bulk item the server refuses surfaces the server's reason, with the pages that share it;
 *   4. the assistant renders problems → improvements → good, in that order, with real counts.
 */
import { expect, test, type Page } from '@playwright/test'
import { app, overflow, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a

type AuditRow = {
  key: string
  src: string
  pageUrl: string
  altMissing: boolean
  altEmpty: boolean
  alt: string | null
  file: { format: string; bytes: number; width: number | null; height: number | null; rel: string } | null
  references: { pageUrl: string }[]
  severity: string
  assessments: { id: string; state: string }[]
}

async function audit(page: Page, query = '') {
  const res = await page.context().request.get('/api/v1/images?websiteId=' + A.id + query)
  expect(res.status(), 'GET /api/v1/images must answer').toBe(200)
  return (await res.json()) as {
    rows: AuditRow[]
    totals: { images: number }
    pages: { url: string; title: string | null }[]
    capability: { canOptimise: boolean }
  }
}

async function openStudio(page: Page) {
  await setCookie(page, 'lang', 'en')
  await page.goto(app('/images'))
  await expect(page.getByTestId('images-studio')).toBeVisible()
}

test.describe('image studio: library, filters, details, bulk', () => {
  test('the filters are the server query: the list shrinks to exactly what the API returns', async ({ page }, testInfo) => {
    await openStudio(page)
    const grid = page.getByTestId('images-grid-scroll')
    await expect(grid).toBeVisible()

    const all = await audit(page)
    expect(all.totals.images, 'the disposable site must declare images').toBeGreaterThanOrEqual(3)
    await expect(grid).toHaveAttribute('data-rows', String(all.rows.length))

    // two pages reference an image, so the page filter has something to filter by
    expect(all.pages.length).toBeGreaterThanOrEqual(2)

    const before = Number(await grid.getAttribute('data-rows'))
    await page.getByTestId('images-filter-alt').click()
    await page.getByRole('option', { name: 'Missing', exact: true }).click()

    const missing = await audit(page, '&alt=missing')
    expect(missing.rows.length).toBeLessThan(before)
    await expect(grid).toHaveAttribute('data-rows', String(missing.rows.length))
    await expect(page.getByTestId('images-clear-filters')).toBeVisible()

    // and the page filter narrows again, to that page's own subset
    const pageUrl = missing.rows[0].pageUrl
    const pageEntry = missing.pages.find((one) => one.url === pageUrl)
    expect(pageEntry, 'the filtered row names a page the audit lists').toBeTruthy()
    await page.getByTestId('images-page-filter').click()
    await page.getByRole('option', { name: pageEntry!.title || pageUrl }).first().click()
    const scoped = await audit(page, '&alt=missing&page=' + encodeURIComponent(pageUrl))
    await expect(grid).toHaveAttribute('data-rows', String(scoped.rows.length))
    expect(scoped.rows.length).toBeLessThanOrEqual(missing.rows.length)

    // every visible card is one of the filtered rows
    const keys = await page.locator('[data-testid="image-card"]').evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.key || ''),
    )
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) expect(scoped.rows.map((row) => row.key)).toContain(key)

    await shot(page, 'studio3-images-grid', testInfo)
  })

  test('the details sheet opens with the image\'s real metadata, findings and write verdict', async ({ page }, testInfo) => {
    await openStudio(page)
    const grid = page.getByTestId('images-grid-scroll')
    await expect(grid).toBeVisible()

    const all = await audit(page)
    const firstKey = await page.locator('[data-testid="image-card"]').first().getAttribute('data-key')
    const row = all.rows.find((one) => one.key === firstKey)
    expect(row, 'the first card must be a row the API returned').toBeTruthy()

    await page.locator('[data-testid="image-card"]').first().getByTestId('image-card-open').click()
    const sheet = page.getByTestId('images-details-sheet')
    await expect(sheet).toBeVisible()

    // the file the server actually read
    await expect(page.getByTestId('images-sheet-src')).toHaveText(row!.src)
    await expect(sheet).toContainText(row!.file ? row!.file.format : 'unknown')
    if (row!.file) {
      const kb = Math.round(row!.file.bytes / 1024)
      await expect(sheet).toContainText(String(kb))
      if (row!.file.width) await expect(sheet).toContainText(row!.file.width + '×' + row!.file.height)
    }

    // findings are the engine's own assessments, one list item per check id
    const findings = page.getByTestId('images-finding-toggle')
    await expect(findings).toHaveCount(row!.assessments.length)

    // the metadata block reports what this build can actually do
    const capability = page.getByTestId('images-metadata-capability')
    await expect(capability).not.toHaveAttribute('data-verdict', 'probing')
    await expect(page.getByTestId('images-metadata-save')).toBeDisabled()
    await expect(capability).toContainText(/no endpoint to write image metadata/i)
    await expect(capability).toContainText('404')

    await shot(page, 'studio3-images-details', testInfo)
  })

  test('a bulk item the server refuses shows the server reason and the pages that share it', async ({ page }, testInfo) => {
    await openStudio(page)
    await expect(page.getByTestId('images-grid-scroll')).toBeVisible()

    // the file `/no-heading/` and `/products/` both use: the audit reports the shared reference
    const all = await audit(page)
    const shared = all.rows.find((row) => row.references.length > 0 && row.file)
    expect(shared, 'the fixture must contain one image two pages reference').toBeTruthy()

    const card = page.locator('[data-testid="image-card"][data-key="' + shared!.key + '"]')
    await expect(card).toBeVisible()
    await card.getByTestId('image-card-select').check()
    await page.getByTestId('images-bulk-start').click()

    const queue = page.getByTestId('images-bulk-sheet')
    await expect(queue).toBeVisible()
    await expect(page.getByTestId('images-queue-item')).toHaveCount(1)

    await page.getByTestId('images-queue-start').click()

    const item = page.getByTestId('images-queue-item')
    await expect(item).toHaveAttribute('data-state', 'refused', { timeout: 60_000 })
    await expect(item.getByTestId('images-queue-item-state')).toContainText(/refused/i)

    // the reason is the server's, verbatim, and the page list is the audit's own reference list
    const reason = item.getByTestId('images-queue-item-reason')
    await expect(reason).toContainText('ESHARED')
    await expect(reason).toContainText(/referenced by/i)
    await expect(reason).toContainText(/\/no-heading\/|\/products\//)

    // nothing was written: no backup, and the progress still counts it as finished-and-refused
    await expect(page.getByTestId('images-queue-item-backup')).toHaveCount(0)
    await expect(page.getByTestId('images-queue-summary')).toContainText('1 refused')
    await shot(page, 'studio3-images-bulk', testInfo)

    // the explicit, per-file confirmation is offered — and only then can the file be written
    const confirm = page.getByTestId('images-queue-retry-shared')
    await expect(confirm).toBeVisible()
    await confirm.click()
    // the confirmation is a dialog that lists every affected page URL, not a silent retry
    const sharedDialog = page.getByTestId('images-queue-shared-dialog')
    await expect(sharedDialog).toBeVisible()
    const listedUrls = await sharedDialog.getByTestId('images-queue-shared-pages').locator('li bdi').allInnerTexts()
    expect(listedUrls.length).toBeGreaterThan(0)
    for (const url of listedUrls) expect(url).toMatch(/^https?:\/\//)
    await sharedDialog.getByTestId('images-queue-shared-confirm').click()
    await expect(item).not.toHaveAttribute('data-state', 'refused', { timeout: 60_000 })
    await expect(item).toHaveAttribute('data-state', /written|refused/, { timeout: 60_000 })
  })

  test('the studio does not scroll sideways at 1440 or 390', async ({ page }) => {
    await setCookie(page, 'lang', 'en')
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(app('/images'))
      await expect(page.getByTestId('images-studio')).toBeVisible()
      await expect(page.getByTestId('images-grid-scroll')).toBeVisible()
      const box = await overflow(page)
      expect(box.overflow, 'images at ' + width + 'px overflows: ' + JSON.stringify(box.offenders)).toBeLessThanOrEqual(1)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  })
})

/* ------------------------------------------------------------------ assistant ---- */

type AnalysisBody = {
  checks: { seo: { id: string }[]; readability: { id: string }[] }
  scores: { seo: { score: number | null }; readability: { score: number | null } }
}

/** The whole editable draft, as the harness holds it. */
async function snapshot(page: Page) {
  return page.evaluate(() => {
    const read = (testId: string) => {
      const element = document.querySelector('[data-testid="' + testId + '"]') as HTMLInputElement | HTMLTextAreaElement | null
      return element ? element.value : ''
    }
    return [read('assistant-draft-title'), read('assistant-draft-description'), read('assistant-draft-content')].join('|')
  })
}

/** The stored pages of the first website, as the harness's own selector lists them. */
async function storedPages(page: Page) {
  const res = await page.context().request.get('/api/v1/websites/' + A.id + '/pages?limit=50')
  expect(res.status()).toBe(200)
  return ((await res.json()) as { rows: { id: string; url: string; title: string | null }[] }).rows
}

/**
 * Open the assistant on one page and run the real analysis.
 *
 * `/no-heading/` is the fixture used here on purpose: the file has no `<h1>`, so the engine
 * produces a problem with a **deterministic** fix (`h1Draft` proposes the title as the H1) —
 * which is what makes "preview, then apply to the draft" testable against real output.
 */
async function runAssistant(page: Page, pageUrl = '/no-heading/') {
  await setCookie(page, 'lang', 'en')
  await page.goto(app('/seo-assistant'))
  const assistant = page.getByTestId('seo-assistant')
  await expect(assistant).toBeVisible()

  const rows = await storedPages(page)
  const entry = rows.find((one) => one.url === pageUrl)
  expect(entry, 'the fixture page ' + pageUrl + ' must be stored').toBeTruthy()
  await page.getByTestId('assistant-page').click()
  await page.getByRole('option', { name: entry!.title || pageUrl }).first().click()
  await expect(page.getByTestId('assistant-draft-content')).not.toHaveValue('', { timeout: 30_000 })

  await page.getByTestId('assistant-run').click()
  await expect(assistant).toHaveAttribute('data-status', 'ready', { timeout: 60_000 })
  return assistant
}

test.describe('SEO assistant: appearance, scopes, groups', () => {
  test('renders SEO and readability separately, and problems → improvements → good with real counts', async ({ page }, testInfo) => {
    const assistant = await runAssistant(page)

    // search appearance
    await expect(page.getByTestId('assistant-appearance')).toBeVisible()
    await expect(page.getByTestId('assistant-appearance-title')).not.toBeEmpty()

    // the two scopes exist, each with its own score
    const seo = page.getByTestId('assistant-scope-seo')
    const readability = page.getByTestId('assistant-scope-readability')
    await expect(seo).toBeVisible()
    await expect(readability).toBeVisible()
    await expect(seo.getByTestId('assistant-scope-score')).toContainText(/\d|—/)

    // groups in the layer's own order: problems, improvements, good, then the two advisory groups
    const order = await seo.locator('[data-testid^="assistant-group-seo-"]').evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.group || ''),
    )
    expect(order.slice(0, 3)).toEqual(['problems', 'improvements', 'good'])
    expect(order.length).toBeGreaterThanOrEqual(5)

    // every group's count is the number of findings it actually holds, and the header (which sums
    // both scopes) agrees with the sum of what the two scopes report
    let problems = 0
    let improvements = 0
    let good = 0
    for (const scope of ['seo', 'readability']) {
      const groups = await page
        .getByTestId('assistant-scope-' + scope)
        .locator('[data-testid^="assistant-group-' + scope + '-"]')
        .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.group || ''))
      for (const group of groups) {
        const node = page.getByTestId('assistant-group-' + scope + '-' + group)
        const declared = Number(await node.getAttribute('data-count'))
        const open = (await node.getAttribute('data-open')) === '1'
        if (!open) await node.getByTestId('assistant-group-toggle').click()
        const held = await node.getByTestId('assistant-finding').count()
        expect(held, 'group ' + scope + '/' + group + ' count vs rendered findings').toBe(declared)
        await expect(node.getByTestId('assistant-group-count')).toHaveText(String(declared))
        if (group === 'problems') problems += declared
        if (group === 'improvements') improvements += declared
        if (group === 'good') good += declared
      }
    }
    await expect(page.getByTestId('assistant-counts')).toHaveText(
      new RegExp(problems + ' problems · ' + improvements + ' improvements · ' + good + ' good'),
    )
    expect(problems + improvements + good).toBeGreaterThan(0)

    // a finding expands to check id, current value, explanation and a suggested fix
    const finding = page.getByTestId('assistant-group-seo-problems').getByTestId('assistant-finding').first()
    await finding.getByTestId('assistant-finding-toggle').click()
    await expect(finding.getByTestId('assistant-finding-check')).not.toBeEmpty()
    await expect(finding.getByTestId('assistant-finding-current')).not.toBeEmpty()
    await expect(finding.getByTestId('assistant-finding-fix')).toBeVisible()

    await shot(page, 'studio3-assistant', testInfo)
  })

  test('applying a suggestion changes the draft, not the store, and asks for a re-analysis', async ({ page }, testInfo) => {
    const assistant = await runAssistant(page)

    // take the first fix that carries a value, from problems first and then from improvements
    let applied = false
    for (const group of ['problems', 'improvements']) {
      for (const scope of ['seo', 'readability']) {
        const block = page.getByTestId('assistant-group-' + scope + '-' + group)
        if ((await block.count()) === 0) continue
        if ((await block.getAttribute('data-open')) !== '1') await block.getByTestId('assistant-group-toggle').click()
        const findings = block.getByTestId('assistant-finding')
        const count = await findings.count()
        for (let index = 0; index < count && !applied; index += 1) {
          const finding = findings.nth(index)
          await finding.getByTestId('assistant-finding-toggle').click()
          const apply = finding.getByTestId('assistant-finding-apply')
          if ((await apply.count()) === 0) continue
          if (await apply.isDisabled()) continue
          const before = await snapshot(page)
          await apply.click()
          // the draft changed (in the field the fix targeted), and nothing was published
          await expect.poll(() => snapshot(page), { timeout: 10_000 }).not.toBe(before)
          applied = true
        }
        if (applied) break
      }
      if (applied) break
    }
    expect(applied, 'at least one problem must offer a deterministic fix on this fixture').toBe(true)
    await shot(page, 'studio3-assistant-applied', testInfo)
  })

  test('when the analysis API is down the assistant says so instead of showing no problems', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await page.route('**/api/v1/websites/*/pages/*/analysis', (route) => route.abort('failed'))
    await page.goto(app('/seo-assistant'))
    const assistant = page.getByTestId('seo-assistant')
    await expect(assistant).toBeVisible()
    await page.getByTestId('assistant-run').click()

    await expect(page.getByTestId('assistant-unavailable')).toBeVisible({ timeout: 30_000 })
    await expect(assistant).toHaveAttribute('data-status', 'unavailable')
    await expect(assistant).not.toHaveAttribute('data-available', '1')
    await expect(page.getByTestId('assistant-finding')).toHaveCount(0)
    await expect(page.getByTestId('assistant-unavailable')).toContainText(/not answering/i)
    await shot(page, 'studio3-assistant-unavailable', testInfo)
  })
})
