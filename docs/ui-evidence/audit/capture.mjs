#!/usr/bin/env node
/**
 * Browser evidence for the Website SEO Audit (UX-E3).
 *
 *   node docs/ui-evidence/audit/capture.mjs <baseUrl> <credsFile> <outDir>
 *
 * It drives the built SPA (`server/admin.mjs` → `dashboard/dist`) on a throwaway server, using a
 * COPY of the demo data. The session is obtained through the product's own
 * `POST /api/v1/auth/login` — the credentials file is read at run time and nothing is typed into
 * the sign-in form.
 *
 * Every screenshot, every assertion and the raw API payload the screen consumes are written into
 * <outDir>. The assertions compare what is rendered with what the API returned; nothing is
 * asserted about a value the script did not read.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..', '..')
const require = createRequire(path.join(root, 'dashboard', 'package.json'))
const { chromium } = require('@playwright/test')

const [baseUrl, credsFile, outDirArg] = process.argv.slice(2)
if (!baseUrl || !credsFile || !outDirArg) {
  console.error('usage: node docs/ui-evidence/audit/capture.mjs <baseUrl> <credsFile> <outDir>')
  process.exit(2)
}
const outDir = path.resolve(outDirArg)
const apiDir = path.join(outDir, 'api')
fs.mkdirSync(apiDir, { recursive: true })

const creds = fs.readFileSync(credsFile, 'utf8')
const email = (creds.match(/^Email:\s*(\S+)/m) || [])[1]
const password = (creds.match(/^Password:\s*(\S+)/m) || [])[1]
if (!email || !password) {
  console.error('cannot read Email/Password from the credentials file')
  process.exit(2)
}

const APP = baseUrl + '/admin/app'
const checks = []
const record = (check, actual, expected) => {
  const ok = String(actual) === String(expected)
  checks.push({ check, expected: String(expected), actual: String(actual), ok })
  console.log((ok ? 'PASS ' : 'FAIL ') + check + ' → ' + actual)
  return ok
}
const assert = (check, actual, expected) => {
  if (!record(check, actual, expected)) throw new Error('assertion failed: ' + check)
}

const writeJson = (name, value) => fs.writeFileSync(path.join(apiDir, name), JSON.stringify(value, null, 1))

const browser = await chromium.launch()

/* ------------------------------------------------------------------ 1. session via the API */
const apiContext = await browser.newContext()
const login = await apiContext.request.post(baseUrl + '/api/v1/auth/login', {
  data: { email, password },
  headers: { 'content-type': 'application/json' },
})
assert('POST /api/v1/auth/login', login.status(), 200)
const loginBody = await login.json()
writeJson('01-login.json', {
  method: 'POST',
  path: '/api/v1/auth/login',
  status: login.status(),
  request: { email: loginBody.user ? loginBody.user.email : email, password: '<read from the demo credentials file, never written here>' },
  response: { user: loginBody.user, csrf: '<redacted>' },
})

const stateRes = await apiContext.request.get(baseUrl + '/api/v1/auth/state')
assert('GET /api/v1/auth/state', stateRes.status(), 200)
const state = await stateRes.json()
writeJson('02-auth-state.json', state)
assert('the API session is authenticated', !state.requiresAuth, true)

const sitesRes = await apiContext.request.get(baseUrl + '/api/admin/sites?limit=100')
assert('GET /api/admin/sites', sitesRes.status(), 200)
const sites = await sitesRes.json()
writeJson('03-admin-sites.json', sites)

const siteId = (sites.rows.find((site) => site.name === 'madeinegyptgate.com') || sites.rows[0]).id
const technicalRes = await apiContext.request.get(
  baseUrl + '/api/v1/websites/' + encodeURIComponent(siteId) + '/technical?limit=500'
)
assert('GET /api/v1/websites/:id/technical', technicalRes.status(), 200)
const technical = await technicalRes.json()
writeJson('04-technical.json', technical)
writeJson('04b-technical-summary.json', {
  websiteId: technical.websiteId,
  baseUrl: technical.baseUrl,
  total: technical.total,
  count: technical.count,
  hasMore: technical.hasMore,
  summary: technical.summary,
  pages: technical.rows.map((row) => ({
    id: row.id,
    url: row.url,
    title: row.title.value,
    analysedAt: row.analyzedAt,
    stale: row.stale,
    noindex: row.robots.noindex,
    robots: row.robots.value,
    canonical: row.canonical.value,
    jsonLd: row.jsonLd.stored ? { valid: row.jsonLd.valid, types: row.jsonLd.types } : null,
    scores: row.analysis ? row.analysis.scores : null,
    ratings: row.analysis
      ? [...row.analysis.seo, ...row.analysis.readability].map((check) => check.id + ':' + check.rating)
      : [],
  })),
})

/** The page this link is about, read back from the API — the editor deep-link assertion uses it. */
const strongRow = technical.rows.find((row) => row.id === 'e3-strong')
assert('the copy carries the prepared page e3-strong', !!strongRow, true)
const pageRes = await apiContext.request.get(
  baseUrl + '/api/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(strongRow.id)
)
assert('GET /api/v1/websites/:id/pages/:pid', pageRes.status(), 200)
writeJson('05-page-e3-strong.json', await pageRes.json())

const sessionCookies = await apiContext.cookies()
await apiContext.close()

/* ------------------------------------------------------------------ 2. the screen */
const run = async ({ lang, theme, width = 1440, height = 900, site = true }) => {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    locale: lang === 'ar' ? 'ar-EG' : 'en-GB',
  })
  await context.addCookies(sessionCookies)
  await context.addCookies([
    { name: 'lang', value: lang, url: baseUrl },
    { name: 'vite-ui-theme', value: theme, url: baseUrl },
    ...(site ? [{ name: 'rankmadar.site', value: siteId, url: baseUrl }] : []),
  ])
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text())
  })
  return { context, page, errors }
}

const shot = async (page, name, fullPage = true) => {
  const file = path.join(outDir, name + '.png')
  await page.screenshot({ path: file, fullPage, animations: 'disabled' })
  console.log('shot ' + name + ' (' + Math.round(fs.statSync(file).size / 1024) + ' kB)')
  checks.push({ screenshot: name, bytes: fs.statSync(file).size })
}

const settle = async (page) => {
  await page.waitForSelector("[data-testid='audit-table']", { timeout: 30_000 })
  await page.waitForTimeout(250)
}

const rowsOf = (page) =>
  page.$$eval("[data-testid='audit-row']", (rows) =>
    rows.map((row) => ({
      page: row.getAttribute('data-page'),
      cls: row.getAttribute('data-class'),
      index: row.getAttribute('data-index'),
      score: row.getAttribute('data-score') === '' ? null : Number(row.getAttribute('data-score')),
      readability: row.getAttribute('data-readability') === '' ? null : Number(row.getAttribute('data-readability')),
      problems: Number(row.getAttribute('data-problems')),
      analysed: row.getAttribute('data-analysed') || null,
      title: (row.querySelector("[data-testid='audit-page-link']") || {}).textContent || '',
      cells: Array.from(row.children).map((cell) => cell.textContent.trim()),
    }))
  )

const summaryCards = (page) =>
  page.$$eval("[data-testid^='audit-summary-']", (cards) =>
    cards.map((card) => ({
      id: card.getAttribute('data-testid'),
      value: Number(card.querySelectorAll('p')[1].textContent.replace(/[^\d.-]/g, '')),
    }))
  )

/* 3.1 default state, both languages and both themes ------------------------------------------ */
const arLight = await run({ lang: 'ar', theme: 'light' })
await arLight.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await settle(arLight.page)
assert('html[dir] in Arabic', await arLight.page.getAttribute('html', 'dir'), 'rtl')
assert('html[lang] in Arabic', await arLight.page.getAttribute('html', 'lang'), 'ar')
assert('the screen title is translated', (await arLight.page.locator('h1').first().textContent()).trim(), 'تدقيق SEO للموقع')
const arRows = await rowsOf(arLight.page)
record('rows rendered from the API count', arRows.length, technical.count)
const arCards = await summaryCards(arLight.page)
const totalCard = arCards.find((card) => card.id === 'audit-summary-total')
record('the summary strip reads the API row count', totalCard && totalCard.value, technical.count)
const classSum = arCards.filter((card) => card.id !== 'audit-summary-total').reduce((n, card) => n + card.value, 0)
record('the six class counts add up to the row count', classSum, technical.count)
await shot(arLight.page, '01-audit-1440-ar-light')

/* the page-level truth: these four records were prepared for these four classes */
const expect = {
  'e3-unanalysed': 'unanalysed',
  'e3-noindex': 'critical',
  'e3-schema': 'critical',
  'e3-strong': 'optimized',
}
for (const [pageId, cls] of Object.entries(expect)) {
  const row = arRows.find((r) => r.page === pageId)
  record('class of ' + pageId, row ? row.cls : 'missing', cls)
}

const enLight = await run({ lang: 'en', theme: 'light' })
await enLight.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await settle(enLight.page)
assert('html[dir] in English', await enLight.page.getAttribute('html', 'dir'), 'ltr')
assert('the screen title in English', (await enLight.page.locator('h1').first().textContent()).trim(), 'Website SEO audit')
const cardBoxes = await enLight.page.$$eval("[data-testid^='audit-summary-']", (cards) =>
  cards.map((card) => {
    const box = card.getBoundingClientRect()
    return { x: box.x, y: box.y, w: box.width, h: box.height }
  })
)
const overlaps = cardBoxes.filter((a, i) =>
  cardBoxes.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
).length
record('the summary cards do not overlap at 1440px', overlaps, 0)
record('the strip carries a card per class plus the total', cardBoxes.length, 7)
await shot(enLight.page, '02-audit-1440-en-light')

const arDark = await run({ lang: 'ar', theme: 'dark' })
await arDark.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await settle(arDark.page)
assert('dark theme is applied', await arDark.page.getAttribute('html', 'class'), 'dark')
await shot(arDark.page, '03-audit-1440-ar-dark')

const enDark = await run({ lang: 'en', theme: 'dark' })
await enDark.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await settle(enDark.page)
await shot(enDark.page, '04-audit-1440-en-dark')

/* 3.2 sorting: score, findings, last analysed ----------------------------------------------- */
const sorted = await run({ lang: 'en', theme: 'light' })
await sorted.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await settle(sorted.page)
const monotonic = (values, direction) =>
  values.every((value, index) => index === 0 || (direction === 'asc' ? values[index - 1] <= value : values[index - 1] >= value))
const scoredOf = (rows) => {
  const scored = rows.filter((row) => row.score !== null).map((row) => row.score)
  const unscoredAtEnd = rows.slice(scored.length).every((row) => row.score === null)
  return { scored, unscoredAtEnd }
}

const defaultRows = await rowsOf(sorted.page)
record('default sort is SEO score, worst first', monotonic(scoredOf(defaultRows).scored, 'asc'), true)
record('a page without a score sorts last, not as a zero', scoredOf(defaultRows).unscoredAtEnd, true)
await shot(sorted.page, '05-audit-sort-score-1440-en-light')

await sorted.page.click("[data-testid='audit-sort-score']")
await sorted.page.waitForTimeout(350)
const flippedRows = await rowsOf(sorted.page)
record('clicking the SEO header flips the direction', monotonic(scoredOf(flippedRows).scored, 'desc'), true)
record('the unscored page still sorts last when descending', scoredOf(flippedRows).unscoredAtEnd, true)
record('the direction is in the URL', sorted.page.url().includes('dir=desc'), true)

await sorted.page.click("[data-testid='audit-sort-problems']")
await sorted.page.waitForTimeout(350)
const byProblems = await rowsOf(sorted.page)
record('sorting by findings is monotonic (most first)', monotonic(byProblems.map((row) => row.problems), 'desc'), true)
await shot(sorted.page, '06-audit-sort-findings-1440-en-light')

await sorted.page.click("[data-testid='audit-sort-analysed']")
await sorted.page.waitForTimeout(350)
const byAnalysed = await rowsOf(sorted.page)
const stamps = byAnalysed.map((row) => (row.analysed ? Date.parse(row.analysed) : null)).filter((value) => value !== null)
record('sorting by last analysis is monotonic (newest first)', monotonic(stamps, 'desc'), true)

await sorted.page.click("[data-testid='audit-sort-indexability']")
await sorted.page.waitForTimeout(350)
const byIndex = await rowsOf(sorted.page)
const indexRank = { noindex: 0, unstated: 1, indexable: 2 }
record(
  'sorting by indexability puts noindex first',
  monotonic(byIndex.map((row) => indexRank[row.index]), 'asc'),
  true
)

/* 3.3 filters: a class card, the indexability selector, and the search box ------------------- */
await sorted.page.click("[data-testid='audit-summary-critical']")
await sorted.page.waitForTimeout(300)
const criticalRows = await rowsOf(sorted.page)
record('the critical card filters the table', criticalRows.length, arCards.find((c) => c.id === 'audit-summary-critical').value)
record('every filtered row is critical', criticalRows.every((row) => row.cls === 'critical'), true)
record('the class filter is in the URL', sorted.page.url().includes('cls=critical'), true)
await shot(sorted.page, '07-audit-filter-critical-1440-en-light')

await sorted.page.click("[data-testid='audit-clear']")
await sorted.page.waitForTimeout(300)
record('clearing the filter restores every row', (await rowsOf(sorted.page)).length, technical.count)

await sorted.page.click("[data-testid='audit-filter-index']")
await sorted.page.getByRole('option', { name: 'noindex' }).click()
await sorted.page.waitForTimeout(300)
const noindexRows = await rowsOf(sorted.page)
record('the indexability filter keeps only noindex pages', noindexRows.length, technical.rows.filter((row) => row.robots.noindex).length)
record('the filtered page is the noindex one', noindexRows[0] && noindexRows[0].page, 'e3-noindex')
record('the index filter is in the URL', sorted.page.url().includes('index=noindex'), true)
await shot(sorted.page, '08-audit-filter-noindex-1440-en-light')

await sorted.page.click("[data-testid='audit-clear']")
await sorted.page.waitForTimeout(200)
await sorted.page.fill("[data-testid='audit-filter-search']", 'legacy')
await sorted.page.waitForTimeout(700)
const searched = await rowsOf(sorted.page)
record('the search box filters client-side', searched.length, 1)
record('the search keeps the legacy catalogue page', searched[0] && searched[0].page, 'e3-schema')
record('the search text reaches the URL', sorted.page.url().includes('q=legacy'), true)
await shot(sorted.page, '09-audit-search-1440-en-light')
await sorted.page.click("[data-testid='audit-clear']")
await sorted.page.waitForTimeout(300)

/* 3.4 the findings panel and the finding deep link ------------------------------------------- */
const findingsRun = await run({ lang: 'en', theme: 'light' })
await findingsRun.page.goto(APP + '/audit?row=e3-schema', { waitUntil: 'domcontentloaded' })
await settle(findingsRun.page)
const panelOpen = await findingsRun.page.locator('#audit-findings-e3-schema').count()
record('?row= opens that page\'s findings panel', panelOpen, 1)
const technicalListed = await findingsRun.page.locator('#audit-findings-e3-schema li[data-finding^="jsonLd/"]').count()
record('the stored JSON-LD defect is listed with its validator id', technicalListed >= 1, true)
await shot(findingsRun.page, '10-audit-findings-1440-en-light')

const jumpRun = await run({ lang: 'ar', theme: 'dark' })
await jumpRun.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await settle(jumpRun.page)
await jumpRun.page.click("[data-page='e3-noindex'] [data-testid='audit-row-actions']")
await jumpRun.page.getByRole('menuitem', { name: /الانتقال إلى ملاحظة|Jump to a finding/ }).hover()
await jumpRun.page.waitForTimeout(200)
const jumpItems = jumpRun.page.locator("[role='menuitem']").filter({ hasText: 'robots' })
record('the jump menu lists the page\'s technical finding', await jumpItems.count() >= 1, true)
await jumpItems.first().click()
await jumpRun.page.waitForTimeout(600)
record('jumping writes the finding into the URL', jumpRun.page.url().includes('finding=e3-noindex'), true)
record('the target finding is on screen and highlighted', await jumpRun.page.locator('#finding-e3-noindex-robots.ring-2').count(), 1)
await shot(jumpRun.page, '11-audit-jump-finding-1440-ar-dark')

/* 3.5 the empty-class state ------------------------------------------------------------------ */
const emptyRun = await run({ lang: 'en', theme: 'light' })
await emptyRun.page.goto(APP + '/audit?cls=improve', { waitUntil: 'domcontentloaded' })
await emptyRun.page.waitForTimeout(800)
const emptyTitle = await emptyRun.page.locator('text=No page is in this class').count()
record('a class with no page explains itself', emptyTitle, 1)
record('the empty class keeps the row count honest', (await emptyRun.page.locator('text=/of 9 pages/').count()) >= 1, true)
await shot(emptyRun.page, '12-audit-empty-class-1440-en-light')

/* 3.6 an error state names the real cause ---------------------------------------------------- */
const errorRun = await run({ lang: 'en', theme: 'light' })
await errorRun.page.route('**/api/v1/websites/*/technical*', (route) =>
  route.fulfill({
    status: 403,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'EFORBIDDEN', message: 'metadata.read is required for this website' } }),
  })
)
await errorRun.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await errorRun.page.waitForTimeout(1200)
const errorText = await errorRun.page.locator('text=HTTP 403 · EFORBIDDEN').count()
record('a refused read shows the server status and code', errorText, 1)
await shot(errorRun.page, '13-audit-error-403-1440-en-light')
await errorRun.context.close()

/* 3.6b the loading state, and an account with no readable website ---------------------------- */
const loadingRun = await run({ lang: 'en', theme: 'light' })
await loadingRun.page.route('**/api/v1/websites/*/technical*', async (route) => {
  await new Promise((resolve) => setTimeout(resolve, 2500))
  return route.continue()
})
await loadingRun.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await loadingRun.page.waitForTimeout(700)
const loadingLabel = await loadingRun.page.locator('text=Reading the stored pages and their analyses from the server').count()
record('the loading state names what it is waiting for', loadingLabel, 1)
await shot(loadingRun.page, '17-audit-loading-1440-en-light', false)
await loadingRun.context.close()

const noSitesRun = await run({ lang: 'en', theme: 'light', site: false })
await noSitesRun.page.route('**/api/admin/sites*', (route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      rows: [],
      total: 0,
      limit: 100,
      offset: 0,
      hasMore: false,
      counts: { sites: 0, filtered: 0, byStatus: {} },
      limits: { defaultLimit: 25, maxLimit: 100 },
      generatedAt: new Date().toISOString(),
    }),
  })
)
await noSitesRun.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
await noSitesRun.page.waitForTimeout(1200)
const noSitesCopy = await noSitesRun.page.locator('text=No website is readable for this account').count()
record('an account with no website says so instead of showing an empty table', noSitesCopy, 1)
await shot(noSitesRun.page, '18-audit-no-website-1440-en-light', false)
await noSitesRun.context.close()

/* 3.7 390 px, both languages ---------------------------------------------------------------- */
for (const [lang, theme] of [
  ['ar', 'light'],
  ['en', 'dark'],
]) {
  const mobile = await run({ lang, theme, width: 390, height: 844 })
  await mobile.page.goto(APP + '/audit', { waitUntil: 'domcontentloaded' })
  await settle(mobile.page)
  const overflow = await mobile.page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }))
  record('390px ' + lang + ': no horizontal page overflow', overflow.scroll, overflow.client)
  const inner = await mobile.page.evaluate(() => {
    const table = document.querySelector("[data-testid='audit-table']")
    const scroller = table.parentElement
    const card = scroller.closest('section')
    return {
      scrolls: scroller.scrollWidth > scroller.clientWidth,
      inCard: Math.round(scroller.clientWidth) <= Math.round(card.getBoundingClientRect().width),
    }
  })
  record('390px ' + lang + ': the table scrolls inside its own card', inner.scrolls, true)
  record('390px ' + lang + ': the scroll container stays inside the card', inner.inCard, true)
  await shot(mobile.page, '14-audit-390-' + lang + '-' + theme)
  await mobile.page.goto(APP + '/audit?row=e3-noindex', { waitUntil: 'domcontentloaded' })
  await settle(mobile.page)
  const overflowPanel = await mobile.page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }))
  record('390px ' + lang + ' with findings open: no overflow', overflowPanel.scroll, overflowPanel.client)
  await shot(mobile.page, '15-audit-390-findings-' + lang + '-' + theme)
  record('390px ' + lang + ': no page errors', mobile.errors.length, 0)
  await mobile.context.close()
}

/* 3.8 the editor deep link opens the right site and page -------------------------------------- */
const editorRun = await run({ lang: 'en', theme: 'light' })
const editorUrl = '/editor?site=' + encodeURIComponent(siteId) + '&page=' + encodeURIComponent(strongRow.id) + '&lang=en'
await editorRun.page.goto(baseUrl + editorUrl, { waitUntil: 'domcontentloaded' })
await editorRun.page.waitForSelector('#ye-title', { timeout: 30_000 })
await editorRun.page.waitForTimeout(800)
record('the editor deep link opens the page the row names', await editorRun.page.inputValue('#ye-title'), strongRow.title.value)
record('the editor reports the stored SEO score', await editorRun.page.locator('#ye-scores').count(), 1)
await shot(editorRun.page, '16-editor-deeplink-1440-en-light', false)
await editorRun.context.close()

/* 3.9 console hygiene on the audit screen ---------------------------------------------------- */
record('no page errors or console errors on /audit (ar, light)', arLight.errors.length, 0)
record('no page errors or console errors on /audit (en, dark)', enDark.errors.length, 0)
await arLight.context.close()
await enLight.context.close()
await arDark.context.close()
await enDark.context.close()
await sorted.context.close()
await findingsRun.context.close()
await jumpRun.context.close()
await emptyRun.context.close()

await browser.close()

const failures = checks.filter((check) => check.ok === false)
fs.writeFileSync(
  path.join(outDir, 'checks.json'),
  JSON.stringify(
    {
      baseUrl,
      websiteId: siteId,
      pages: technical.count,
      classes: Object.fromEntries(arCards.filter((c) => c.id !== 'audit-summary-total').map((c) => [c.id.replace('audit-summary-', ''), c.value])),
      total: checks.length,
      failed: failures.length,
      checks,
    },
    null,
    1
  )
)
console.log('\n' + (checks.length - failures.length) + '/' + checks.length + ' checks passed')
if (failures.length) {
  console.error(JSON.stringify(failures, null, 1))
  process.exit(1)
}
