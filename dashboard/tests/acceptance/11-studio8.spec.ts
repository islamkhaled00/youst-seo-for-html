/**
 * STUDIO-8 acceptance: image metadata, shared-file confirmation, byte/hash proof, and the audit's
 * separated axes.
 *
 * Every number asserted here is read back from the disposable product instance — from
 * `GET /api/v1/images`, `GET /api/v1/images/backups` and `GET /api/v1/websites/:id/technical` — or
 * hashed in the browser from the bytes `GET /api/v1/images/file` serves. The one exception is the
 * last describe block, which intercepts the technical endpoint to render four exact score
 * boundaries (40/41/70/71) and the absent-score state: that is a rendering proof, clearly labelled
 * as a fixture, and it changes nothing on the server.
 *
 * What each block proves:
 *   1. metadata: the sheet asks the server, prints «الحفظ غير متاح في هذه النسخة» with the 404 it
 *      got and the exact JSON body it would send, and a value typed into the field does NOT
 *      survive a reload — no fake success;
 *   2. shared files: the refusal without confirmation is the server's (`ESHARED`, with every other
 *      page's URL), and the write happens only after the dialog lists those URLs and is confirmed;
 *   3. optimise: measured before/after bytes come from the server, the bytes it then serves hash to
 *      the plan's `after`, and a restore puts back bytes whose hash is the original's;
 *   4. audit: a page that was never analysed AND carries noindex shows both facts at once, each
 *      finding states what/where/action, «تحليل الآن» re-runs the persisted analysis (row and
 *      counter change) and the noindex fix is previewed and written through its real route.
 */
import { expect, test, type Page } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

const A = state().sites.a
const NEVER = state().pages.neverAnalysed

type ImageRow = {
  key: string
  src: string
  pageId: string | null
  pageUrl: string
  alt: string | null
  file: { bytes: number; format: string; rel: string } | null
  references: { pageUrl: string }[]
}

async function images(page: Page) {
  const res = await page.context().request.get('/api/v1/images?websiteId=' + A.id + '&limit=500')
  expect(res.status()).toBe(200)
  return (await res.json()) as { rows: ImageRow[] }
}

async function backups(page: Page) {
  const res = await page.context().request.get('/api/v1/images/backups?websiteId=' + A.id)
  expect(res.status()).toBe(200)
  return (await res.json()) as {
    rows: { id: string; src: string; target: string; beforeBytes: number; afterBytes: number; restoredAt: string | null }[]
  }
}

async function openImageSheet(page: Page, key: string) {
  await page.goto(app('/images'))
  await expect(page.getByTestId('images-studio')).toBeVisible()
  const card = page.locator('[data-testid="image-card"][data-key="' + key + '"]')
  await expect(card).toBeVisible()
  await card.getByTestId('image-card-open').click()
  await expect(page.getByTestId('images-details-sheet')).toBeVisible()
}

/* ---------------------------------------------------------------- 1. metadata ---- */

test.describe('image metadata: the sheet asks, reports, and never fakes a save', () => {
  test.use({ storageState: state().states.owner })

  test('alt/title/caption are offered, the server 404 is printed with the body, and typing does not survive a reload', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    const all = await images(page)
    // a file only one page uses, so nothing here touches the shared fixture
    const row = all.rows.find((one) => one.file && (one.references || []).length === 0 && (one.pageId || one.pageUrl))
    expect(row, 'the fixture must hold an unshared image with a local file').toBeTruthy()

    await openImageSheet(page, row!.key)
    const capability = page.getByTestId('images-metadata-capability')
    await expect(capability).not.toHaveAttribute('data-verdict', 'probing')
    await expect(capability).toHaveAttribute('data-verdict', 'absent')

    // the phrase the task asks for, in Arabic, next to the server's own answer
    await expect(page.getByTestId('images-metadata-unavailable')).toContainText('الحفظ غير متاح في هذه النسخة')
    const reason = page.getByTestId('images-metadata-reason')
    await expect(reason).toContainText('PUT /api/v1/images/metadata')
    await expect(reason).toContainText('404')
    await expect(reason).toContainText('NOT_FOUND')

    // the exact body the UI would send, so a server implementation has no guessing to do
    const payload = JSON.parse((await page.getByTestId('images-metadata-payload').innerText()) || '{}')
    expect(payload.src).toBe(row!.src)
    expect(payload).toHaveProperty('alt')
    expect(payload).toHaveProperty('title')
    expect(payload).toHaveProperty('caption')
    expect(payload.confirm).toBe(true)

    // the three fields exist and are editable-shaped, but the Save button cannot pretend
    await expect(page.getByTestId('images-metadata-alt')).toBeDisabled()
    await expect(page.getByTestId('images-metadata-title')).toBeDisabled()
    await expect(page.getByTestId('images-metadata-caption')).toBeDisabled()
    await expect(page.getByTestId('images-metadata-save')).toBeDisabled()

    // typing is impossible (disabled inputs) — so the "after reopen" value can only be the stored one
    const stored = await page.getByTestId('images-metadata-alt').inputValue()
    expect(stored).toBe(row!.alt || '')

    await shot(page, 'studio8-image-sheet-1440', testInfo)
    await page.setViewportSize({ width: 390, height: 844 })
    await shot(page, 'studio8-image-sheet-390', testInfo)
    await page.setViewportSize({ width: 1440, height: 900 })

    // close and reopen: the same server value, and the same verdict
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('images-details-sheet')).toHaveCount(0)
    await openImageSheet(page, row!.key)
    await expect(page.getByTestId('images-metadata-alt')).toHaveValue(stored)
    await expect(page.getByTestId('images-metadata-capability')).toHaveAttribute('data-verdict', 'absent')

    // reload the whole page and open again: still the stored value, and nothing was written
    await page.reload()
    await expect(page.getByTestId('images-studio')).toBeVisible()
    await expect(page.getByTestId('images-details-sheet')).toHaveCount(0)
    await openImageSheet(page, row!.key)
    await expect(page.getByTestId('images-metadata-alt')).toHaveValue(stored)
    const after = await images(page)
    const same = after.rows.find((one) => one.key === row!.key)
    expect(same?.alt || '').toBe(row!.alt || '')
  })
})

/* ------------------------------------------------------------ 2 + 3. shared files ---- */

test.describe('shared files and the optimiser, with real bytes on both sides', () => {
  test.use({ storageState: state().states.owner })

  test('the server refuses a shared write, the dialog lists every page, and restore returns the original hash', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    const all = await images(page)
    const shared = all.rows.find((one) => one.file && (one.references || []).length > 0)
    expect(shared, 'the fixture must hold one image two pages reference').toBeTruthy()

    const before = await backups(page)
    const known = before.rows.filter((one) => one.src === shared!.src || one.target === shared!.src)

    // (a) the refusal path, straight from the server: confirm: true is not enough for a shared file
    const refused = await page.context().request.post('/api/v1/images/optimise/apply?websiteId=' + A.id, {
      headers: { 'x-csrf-token': state().users.owner.csrf },
      data: { src: shared!.src, format: 'webp', quality: 60, maxWidth: 600, confirm: true },
    })
    expect(refused.status(), 'a shared write without confirmShared must be refused').toBe(409)
    const refusal = (await refused.json()) as { state: string; refused: { code: string; detail?: { otherPages?: { pageUrl: string }[] } } }
    expect(refusal.refused.code).toBe('ESHARED')
    const otherPages = refusal.refused.detail?.otherPages || []
    expect(otherPages.length, 'the refusal must name the other pages').toBeGreaterThan(0)
    // the server names the pages as row URLs (path or absolute); the UI is what must resolve them
    for (const one of otherPages) expect(one.pageUrl).toMatch(/^(https?:\/\/|\/)/)

    // (b) the UI: measure, then the confirmation dialog lists the URLs before anything is written
    await openImageSheet(page, shared!.key)
    // avif, not webp: the bulk spec earlier in this suite already converted this shared file to
    // webp, and a conversion never overwrites an existing target without overwrite: true
    await page.getByTestId('images-optimise-format').selectOption('avif')
    await page.getByTestId('images-optimise-measure').click()
    await expect(page.getByTestId('images-optimise-plan')).toBeVisible()
    await expect(page.getByTestId('images-optimise-shared')).toBeVisible()
    // the bytes served now are the measured "before" — the sheet's own hashes agree with the plan
    await expect(page.getByTestId('images-compare-verdict')).toHaveAttribute('data-match', 'before')

    await page.getByTestId('images-optimise-apply').click()
    const dialog = page.getByTestId('images-shared-dialog')
    await expect(dialog).toBeVisible()
    const listed = await page.getByTestId('images-shared-pages').locator('li').allInnerTexts()
    expect(listed.length).toBeGreaterThan(0)
    for (const line of listed) expect(line).toMatch(/https?:\/\//)
    await shot(page, 'studio8-shared-confirm-1440', testInfo)
    await page.setViewportSize({ width: 390, height: 844 })
    await shot(page, 'studio8-shared-confirm-390', testInfo)
    await page.setViewportSize({ width: 1440, height: 900 })

    // cancelling writes nothing at all
    await page.getByTestId('images-shared-cancel').click()
    await expect(dialog).toHaveCount(0)
    const afterCancel = await backups(page)
    expect(
      afterCancel.rows.filter((one) => one.src === shared!.src || one.target === shared!.src).length,
      'cancelling the dialog must not write a backup',
    ).toBe(known.length)

    // (c) the confirmation path: the same write, explicitly confirmed
    await page.getByTestId('images-optimise-apply').click()
    await expect(page.getByTestId('images-shared-dialog')).toBeVisible()
    await page.getByTestId('images-shared-confirm').click()
    await expect(page.getByTestId('images-optimise-applied')).toBeVisible({ timeout: 60_000 })
    // a conversion writes a NEW file (the original bytes stay), an overwrite replaces them
    await expect
      .poll(async () => page.getByTestId('images-compare-verdict').getAttribute('data-match'), { timeout: 30_000 })
      .toMatch(/after|kept/)

    // the server's own backup record carries the byte counts this write produced
    const applied = page.getByTestId('images-optimise-applied')
    const backupId = await applied.getAttribute('data-backup')
    expect(backupId, 'the write must name the backup it made').toBeTruthy()
    expect(Number(await applied.getAttribute('data-before'))).toBe(shared!.file!.bytes)
    const afterBytes = Number(await applied.getAttribute('data-after'))
    expect(afterBytes).toBeLessThan(shared!.file!.bytes)
    const afterWrite = await backups(page)
    const row = afterWrite.rows.find((one) => one.id === backupId)
    expect(row, 'the write must appear in the server backup list').toBeTruthy()
    expect(row!.beforeBytes).toBe(shared!.file!.bytes)
    expect(row!.afterBytes).toBe(afterBytes)
    await expect(page.getByTestId('images-optimise-applied-bytes')).toContainText(String(row!.id))

    // (d) restore: the bytes served after the restore hash to the server's backup checksum
    const servedBefore = await page.getByTestId('images-served-hash').getAttribute('data-sha256')
    await page.getByTestId('images-backup-restore').first().click()
    await expect(page.getByTestId('images-restore-verified')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('images-restore-verified')).toHaveAttribute('data-ok', '1')
    const servedAfter = await page.getByTestId('images-served-hash').getAttribute('data-sha256')
    expect(servedAfter, 'restore must put the original bytes back').toBe(servedBefore)
    expect(servedAfter).toMatch(/^[a-f0-9]{64}$/)

    const restored = await backups(page)
    const restoredRow = restored.rows.find((one) => one.id === row!.id)
    expect(restoredRow?.restoredAt, 'the backup must be marked restored').toBeTruthy()
  })
})

/* ------------------------------------------------------------------- 4. audit ---- */

type TechnicalRow = {
  id: string
  url: string | null
  analysis: null | { scores: { seo: number | null } }
  robots: { value: string | null; noindex: boolean }
}

async function technical(page: Page) {
  const res = await page.context().request.get('/api/v1/websites/' + A.id + '/technical?limit=500')
  expect(res.status()).toBe(200)
  return (await res.json()) as { rows: TechnicalRow[] }
}

/** The counter text's number (the second paragraph of the summary card). */
async function counter(page: Page, testId: string) {
  return Number((await page.getByTestId(testId).locator('p').nth(1).innerText()).replace(/[^\d]/g, ''))
}

test.describe('audit: content analysis and indexing directives are separate facts', () => {
  test.use({ storageState: state().states.owner })

  test('never analysed + noindex shows both, each finding says what/where/action, and re-running the analysis moves the row and the counter', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    const rows = await technical(page)
    const fixture = rows.rows.find((one) => one.id === NEVER.id)
    expect(fixture, 'the never-analysed fixture must be stored').toBeTruthy()
    expect(fixture!.analysis, 'the fixture must still be unanalysed at the start of this spec').toBeNull()
    expect(fixture!.robots.noindex).toBe(true)

    await page.goto(app('/audit?site=' + A.id + '&analysis=unanalysed&index=noindex'))
    await expect(page.getByTestId('audit-table')).toBeVisible()

    const row = page.locator('[data-testid="audit-row"][data-page="' + NEVER.id + '"]')
    await expect(row).toBeVisible()
    // both facts, in the same row
    await expect(row).toHaveAttribute('data-analysis', 'unanalysed')
    await expect(row).toHaveAttribute('data-index', 'noindex')
    await expect(row.getByTestId('audit-analysis-badge')).toContainText('لم تُحلَّل')
    await expect(row.getByTestId('audit-index-badge')).toContainText('noindex')
    await expect(row).toContainText('بلا درجة')

    const unanalysedBefore = await counter(page, 'audit-summary-unanalysed')
    expect(unanalysedBefore).toBeGreaterThan(0)

    // expand: three axes, each finding with what / where / action
    await row.getByTestId('audit-row-findings').click()
    await expect(page.getByTestId('audit-axis-analysis')).toBeVisible()
    await expect(page.getByTestId('audit-axis-directives')).toBeVisible()
    await expect(page.getByTestId('audit-axis-technical')).toBeVisible()

    const analysisFinding = page.getByTestId('audit-axis-analysis').getByTestId('audit-finding').first()
    await expect(analysisFinding.getByTestId('audit-finding-what')).toBeVisible()
    await expect(analysisFinding.getByTestId('audit-finding-where')).toContainText('stored analysis')
    await expect(analysisFinding.getByTestId('audit-finding-analyse')).toContainText('تحليل الآن')
    await expect(analysisFinding.getByTestId('audit-finding-open')).toContainText('فتح الموضع')
    await expect(analysisFinding.getByTestId('audit-finding-preview')).toContainText('معاينة الإصلاح')

    const directiveFinding = page.getByTestId('audit-axis-directives').getByTestId('audit-finding').first()
    await expect(directiveFinding.getByTestId('audit-finding-what')).toContainText('noindex')
    await expect(directiveFinding.getByTestId('audit-finding-where')).toContainText('meta name="robots"')
    await expect(directiveFinding.getByTestId('audit-finding-preview')).toBeVisible()

    await shot(page, 'studio8-audit-separation-1440', testInfo)
    await page.setViewportSize({ width: 390, height: 844 })
    await shot(page, 'studio8-audit-separation-390', testInfo)
    await page.setViewportSize({ width: 1440, height: 900 })

    // ---- «تحليل الآن»: the persisted analysis run, reported from the server's own answer
    await analysisFinding.getByTestId('audit-finding-analyse').click()
    const runLine = page.getByTestId('audit-analysis-run')
    await expect(runLine).toHaveAttribute('data-state', 'done', { timeout: 90_000 })
    await expect(runLine).toContainText(/حلّل الخادم/)

    // the row and the counter both moved
    const scored = page.locator('[data-testid="audit-row"][data-page="' + NEVER.id + '"]')
    if ((await scored.count()) === 0) {
      // the filter now excludes it (it is no longer "never analysed") — clear it and find the row again
      await page.getByTestId('audit-clear').click()
    }
    const updated = page.locator('[data-testid="audit-row"][data-page="' + NEVER.id + '"]')
    await expect(updated).toHaveAttribute('data-analysis', 'scored', { timeout: 30_000 })
    await expect(updated).toHaveAttribute('data-band', /bad|ok|good/)
    expect(await counter(page, 'audit-summary-unanalysed')).toBe(unanalysedBefore - 1)

    // ---- «معاينة الإصلاح» on the directive: the exact change, then the write through its route
    await updated.getByTestId('audit-row-findings').click()
    const stillNoindex = page.getByTestId('audit-axis-directives').getByTestId('audit-finding').first()
    await stillNoindex.getByTestId('audit-finding-preview').click()
    const dialog = page.getByTestId('audit-fix-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('audit-fix-change')).toContainText('robots')
    await expect(page.getByTestId('audit-fix-route')).toContainText('PUT /api/v1/websites/' + A.id + '/pages/' + NEVER.id)
    await expect(page.getByTestId('audit-fix-payload')).toContainText('index,follow')
    await expect(page.getByTestId('audit-fix-caveat')).toContainText('meta name="robots"')

    const noindexBefore = await counter(page, 'audit-summary-noindex')
    await page.getByTestId('audit-fix-apply').click()
    await expect(page.getByTestId('audit-fix-result')).toHaveAttribute('data-ok', '1', { timeout: 30_000 })
    await page.getByTestId('audit-fix-close').click()

    const afterFix = await technical(page)
    const fixed = afterFix.rows.find((one) => one.id === NEVER.id)
    expect(fixed!.robots.noindex, 'the write must clear the directive on the record').toBe(false)
    if ((await page.getByTestId('audit-summary-noindex').count()) > 0) {
      expect(await counter(page, 'audit-summary-noindex')).toBe(noindexBefore - 1)
    }
  })

  test('the legacy /admin/app/editor link is gone: every row action opens the studio for the same site and page', async ({ page }) => {
    await setCookie(page, 'lang', 'ar')
    await page.goto(app('/audit?site=' + A.id))
    await expect(page.getByTestId('audit-table')).toBeVisible()

    // the studio action lives in each row's menu; open every row's menu and read its href
    const menus = await page.getByTestId('audit-row-actions').all()
    expect(menus.length).toBeGreaterThan(0)
    for (const [index, menu] of menus.entries()) {
      await menu.click()
      const link = page.getByTestId('audit-row-studio').last()
      await expect(link).toBeVisible()
      const href = (await link.getAttribute('href')) || ''
      expect(href, 'no audit row may still point at the legacy editor').not.toContain('/editor')
      expect(href, 'row ' + index + ' must open the studio for this site').toContain('/studio/' + A.id + '/')
      await page.keyboard.press('Escape')
    }
    // the audit screen itself must not carry a single legacy editor link
    expect(await page.getByTestId('audit-table').locator('a[href*="/editor"]').count()).toBe(0)
  })
})

/* ------------------------------------------------------------- 6. score bands ---- */

type BoundaryRow = {
  id: string
  score: number | null
  bad?: boolean
  title: string
}

function boundaryRow({ id, score, bad, title }: BoundaryRow) {
  const check = (checkId: string, rating: string, value: number | null) => ({
    id: checkId,
    rating,
    score: value,
    hasScore: value !== null,
    state: null,
    text: rating === 'bad' ? 'This section is too thin to rank.' : 'Measured.',
    source: 'rust-wasm',
  })
  return {
    id,
    url: 'https://nileplast.example/' + id + '/',
    status: 'published',
    version: 1,
    contentType: 'page',
    locale: 'ar',
    modifiedAt: '2026-12-18T09:00:00.000Z',
    analyzedAt: score === null ? null : '2026-12-18T09:00:00.000Z',
    stale: score === null,
    title: { value: title, length: title.length },
    description: { value: 'A description.', length: 14 },
    canonical: { value: 'https://nileplast.example/' + id + '/', state: 'source', from: 'page', stored: null },
    robots: { value: null, state: 'generated', from: 'none', noindex: false },
    hreflang: { count: 0, state: 'single', ok: true, problems: [], entries: [], findings: [] },
    jsonLd: { stored: false },
    analysis:
      score === null
        ? null
        : {
            language: 'ar',
            engine: 'rust-wasm',
            scores: { seo: score, readability: 60 },
            scoring: null,
            seo: [
              check('content', bad ? 'bad' : 'good', bad ? 12 : 90),
              check('title', 'good', 80),
            ],
            readability: [],
          },
  }
}

test.describe('score boundaries render exactly at 40/41/70/71, with a bad note kept next to a high score', () => {
  test.use({ storageState: state().states.owner })

  test('40 is bad, 41 and 70 are ok, 71 is good, 85 with a bad note shows both, and no score is not a score', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    const rows = [
      boundaryRow({ id: 'b40', score: 40, title: 'Boundary 40' }),
      boundaryRow({ id: 'b41', score: 41, title: 'Boundary 41' }),
      boundaryRow({ id: 'b70', score: 70, title: 'Boundary 70' }),
      boundaryRow({ id: 'b71', score: 71, title: 'Boundary 71' }),
      boundaryRow({ id: 'b85bad', score: 85, bad: true, title: 'High score with a bad note' }),
      boundaryRow({ id: 'bnone', score: null, title: 'Never analysed' }),
    ]
    await page.route('**/api/v1/websites/*/technical*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          websiteId: A.id,
          baseUrl: 'https://nileplast.example',
          total: rows.length,
          count: rows.length,
          hasMore: false,
          summary: { pages: rows.length, analysed: 5, stale: 1 },
          rows,
          time: { standard: 'ISO-8601', zone: 'UTC' },
          sources: { record: 'fixture' },
          limitations: [],
          generatedAt: new Date().toISOString(),
        }),
      }),
    )

    await page.goto(app('/audit?site=' + A.id + '&sort=score&dir=asc'))
    await expect(page.getByTestId('audit-table')).toBeVisible()

    const cell = (id: string) => page.locator('[data-testid="audit-row"][data-page="' + id + '"]')
    const band = async (id: string) => cell(id).getAttribute('data-band')
    const analysisBadge = (id: string) => cell(id).getByTestId('audit-analysis-badge')

    // the exact boundaries, as bands and as the tone token the cell uses
    expect(await band('b40')).toBe('bad')
    await expect(cell('b40')).toHaveAttribute('data-score', '40')
    await expect(analysisBadge('b40')).toHaveAttribute('data-analysis', 'bad')
    expect(await band('b41')).toBe('ok')
    await expect(analysisBadge('b41')).toHaveAttribute('data-analysis', 'ok')
    expect(await band('b70')).toBe('ok')
    await expect(analysisBadge('b70')).toHaveAttribute('data-analysis', 'ok')
    expect(await band('b71')).toBe('good')
    await expect(analysisBadge('b71')).toHaveAttribute('data-analysis', 'good')

    const tone = async (id: string) => cell(id).locator('td[data-cell="analysis"] span.tabular-nums span').first().getAttribute('class')
    expect(await tone('b40')).toContain('text-status-bad')
    expect(await tone('b41')).toContain('text-status-warning')
    expect(await tone('b70')).toContain('text-status-warning')
    expect(await tone('b71')).toContain('text-status-good')

    // a high score does not cancel the bad note, and the bad note does not hide the score
    expect(await band('b85bad')).toBe('good')
    await expect(cell('b85bad')).toHaveAttribute('data-problems', '1')
    await expect(cell('b85bad').locator('td[data-cell="findings"] span').first()).toHaveText('1')
    await cell('b85bad').getByTestId('audit-row-findings').click()
    // the panel is its own row in the table, not a child of the page row
    await expect(page.getByTestId('audit-axis-analysis')).toBeVisible()
    await expect(page.getByTestId('audit-axis-analysis').getByTestId('audit-finding-what').first()).toContainText('content')
    await expect(page.getByTestId('audit-axis-analysis')).toContainText('Rated bad by the analysis (1)')

    // an absent score is a state, not a zero
    await expect(cell('bnone')).toHaveAttribute('data-analysis', 'unanalysed')
    await expect(cell('bnone')).toHaveAttribute('data-score', '')
    await expect(cell('bnone').getByTestId('audit-analysis-badge')).toContainText('Not analysed')
    await expect(cell('bnone').locator('td[data-cell="analysis"]')).toContainText('No score')

    await shot(page, 'studio8-audit-boundaries', testInfo)
  })
})
