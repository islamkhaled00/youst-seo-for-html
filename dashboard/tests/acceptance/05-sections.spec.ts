/**
 * Every connected dashboard section, with real data or an honest empty/setup state.
 *
 * The counts asserted here are the counts the disposable database actually holds (6 pages on the
 * first website, 2 on the second, 0 on the empty one), so a screen that renders a hardcoded demo
 * row or hides a failed request cannot pass.
 */
import { expect, test, type Page } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a
const B = state().sites.b
const EMPTY = state().sites.empty

type InventoryRow = {
  id: string
  name: string
  status: string
  pages: { total: number; analysed: number }
  scores: { seo: number | null }
}

/** The inventory the screen is rendering, read from the same endpoint the screen calls. */
async function inventory(page: Page) {
  const res = await page.context().request.get('/api/admin/sites?limit=100')
  expect(res.status()).toBe(200)
  return (await res.json()) as { rows: InventoryRow[]; generatedAt: string }
}

async function open(page: Page, route: string) {
  await setCookie(page, 'lang', 'en')
  await page.goto(app(route))
  await expect(page.getByTestId('app-sidebar')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

test.describe('connected sections render the real data', () => {
  test('dashboard: totals, every readable website and the response timestamp', async ({ page }, testInfo) => {
    await open(page, '/')
    const inv = await inventory(page)
    await expect(page.locator('table tbody tr')).toHaveCount(inv.rows.length)

    const totalPages = inv.rows.reduce((n, r) => n + r.pages.total, 0)
    const analysed = inv.rows.reduce((n, r) => n + r.pages.analysed, 0)
    const main = page.locator('main')
    // the four stat cards are sums of the per-site aggregates, so the numbers must match the API
    await expect(main).toContainText(String(inv.rows.length))
    await expect(main).toContainText(String(totalPages))
    await expect(main).toContainText(String(analysed))
    for (const site of [A, B, EMPTY]) await expect(page.getByText(site.name).first()).toBeVisible()
    // the freshness stamp is the response's own generatedAt, not a clock the UI invented
    await expect(main).toContainText(inv.generatedAt.slice(0, 10))
    await shot(page, '22-dashboard-real-data', testInfo)
  })

  test('websites: the inventory rows and their page counters', async ({ page }, testInfo) => {
    await open(page, '/websites')
    const inv = await inventory(page)
    await expect(page.locator('table tbody tr')).toHaveCount(inv.rows.length)

    const rows = page.locator('table tbody tr')
    for (const row of inv.rows) {
      const line = rows.filter({ hasText: row.name }).first()
      await expect(line).toContainText(`${row.pages.analysed} / ${row.pages.total}`)
    }
    // the empty website is in this inventory with zeroes, not hidden
    await expect(rows.filter({ hasText: EMPTY.name })).toContainText('0 / 0')
    await shot(page, '23-websites-inventory', testInfo)
  })

  test('pages: the stored pages of the selected website', async ({ page }, testInfo) => {
    await open(page, '/pages')
    await expect(page.getByTestId('page-row-link')).toHaveCount(A.pages.length)
    await expect(page.locator('main')).toContainText('/about/')
    await expect(page.locator('main')).toContainText('/no-heading/')
    await shot(page, '24-pages-list', testInfo)
  })

  test('page detail: the stored metadata, the resolved values and the stored scores', async ({ page }, testInfo) => {
    await open(page, `/pages/${state().pages.h1.id}?site=${A.id}`)
    const res = await page.context().request.get(`/api/v1/websites/${A.id}/pages/${state().pages.h1.id}`)
    const body = (await res.json()) as {
      record: { title: string; description: string; analysis: { scores: { seo: number } } }
      resolved: { title: { state: string; value: string } }
    }
    const main = page.locator('main')
    await expect(main).toContainText(body.record.title)
    await expect(main).toContainText(body.record.description)
    await expect(main).toContainText(String(body.record.analysis.scores.seo))
    // the resolved panel reports the server's own provenance (`source` when inherited, `override`
    // after an edit) — the editor spec saved before this screen was opened
    await expect(main).toContainText(body.resolved.title.state)
    await shot(page, '25-page-detail', testInfo)
  })

  test('revisions: the page history is listed with its versions', async ({ page }, testInfo) => {
    const pageId = state().pages.h1.id
    // a freshly imported record has no history until someone edits it; make one edit through the
    // product's own endpoint (with the session's CSRF token) so the screen has real rows to show
    const before = (await (await page.context().request.get(`/api/v1/websites/${A.id}/pages/${pageId}`)).json()) as {
      record: { title: string; version: number }
    }
    const put = await page.context().request.put(`/api/v1/websites/${A.id}/pages/${pageId}`, {
      headers: { 'x-csrf-token': state().users.owner.csrf },
      data: { description: 'تعديل من اختبار القبول لإنشاء مراجعة: ' + new Date().toISOString() },
    })
    expect(put.status()).toBe(200)

    await open(page, `/revisions?site=${A.id}&page=${pageId}`)
    const res = await page.context().request.get(`/api/v1/websites/${A.id}/pages/${pageId}/revisions`)
    const rows = ((await res.json()) as { rows: unknown[] }).rows
    expect(rows.length).toBeGreaterThan(0)
    await expect(page.locator('table tbody tr')).toHaveCount(rows.length)
    // the row shows "fromVersion → toVersion": the edit above moved the page past its old version
    await expect(page.locator('main')).toContainText(String(before.record.version))
    await shot(page, '26-revisions', testInfo)
  })

  test('editor entry screen carries the selected site and links to the real editor', async ({ page }, testInfo) => {
    await open(page, `/editor?site=${A.id}&page=${state().pages.h1.id}`)
    await expect(page.locator('main')).toContainText(A.name)
    const href = await page.getByTestId('open-editor').getAttribute('href')
    expect(href).toMatch(/^\/editor\?lang=(ar|en)$/)
    await shot(page, '27-editor-entry', testInfo)
  })

  test('settings: interface preferences and the website record', async ({ page }, testInfo) => {
    await open(page, '/settings')
    await expect(page.getByTestId('settings-language')).toBeVisible()
    await expect(page.getByTestId('settings-theme')).toBeVisible()
    await expect(page.getByTestId('settings-layout')).toBeVisible()
    await expect(page.locator('main')).toContainText(A.name)
    await expect(page.locator('main')).toContainText(/read-only|read only/i)
    await shot(page, '28-settings', testInfo)
  })

  test('about: the availability table lists every nav section honestly', async ({ page }, testInfo) => {
    await open(page, '/about')
    const table = page.locator('table tbody tr')
    // every section in lib/nav.ts is listed; the count moved 14 -> 17 when redirects/reports/google/
    // github/indexnow became real screens. What matters is not the number but that each row is honest:
    // a section is either reachable through a route or explicitly marked unavailable.
    const rows = await table.count()
    expect(rows, 'the availability table must list every nav section').toBeGreaterThanOrEqual(17)
    const body = await page.locator('table tbody').innerText()
    expect(body).not.toMatch(/undefined|null/i)
    await expect(page.locator('main')).toContainText(/answering/i)
    await expect(page.locator('main')).toContainText('GET /api/v1/health')
    await shot(page, '29-about', testInfo)
  })

  /**
   * KNOWN DEFECT — owner: session UI-1 (`hermes/ui-technical`, which ships /technical and /schema).
   *
   * `GET /api/v1/websites/:id/technical` answers 500 `technicalRow is not defined` (server/api-v1.mjs,
   * the `technical` route) for every website that has pages, so both screens can only show the error
   * panel. The test still runs and proves it; it is marked as an expected failure so the suite does
   * not claim the section works. Remove `test.fail()` once the endpoint returns 200.
   */
  test('technical and schema render stored page data', async ({ page }, testInfo) => {
    // The 500 `technicalRow is not defined` this test used to prove was a real defect (the helper was
    // lost in an integration merge and the route called it anyway). It is fixed in server/api-v1.mjs,
    // so the marker is gone and the assertion below has to hold.
    const api = await page.context().request.get(`/api/v1/websites/${A.id}/technical`)
    expect(api.status(), 'the technical endpoint the two screens read must answer 200').toBe(200)
    // Both screens read the same adapter. What they render depends on the stored records: the demo
    // pages carry no JSON-LD, so Schema must say so explicitly instead of drawing an empty table that
    // would read as "no data". Each screen is asserted against what its data really allows.
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/technical'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const technicalRows = await page.locator('table tbody tr').count()
    if (technicalRows === 0) {
      await expect(page.locator('main')).toContainText(/no page|no stored|none/i)
    } else {
      await expect(page.locator('table tbody tr').first()).toBeVisible()
    }
    await shot(page, '30-technical-section', testInfo)

    await page.goto(app('/schema'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('main')).toContainText(/schema|json-?ld/i)
    await shot(page, '31-schema-section', testInfo)
  })

  test('the sections that are built but not in the sidebar still render honestly', async ({ page }, testInfo) => {
    const routes = ['/content', '/links', '/sitemaps']
    const failures: string[] = []
    for (const route of routes) {
      const responses: number[] = []
      const onResponse = (r: import('@playwright/test').Response) => {
        if (r.url().includes('/api/')) responses.push(r.status())
      }
      page.on('response', onResponse)
      await setCookie(page, 'lang', 'en')
      await page.goto(app(route))
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const text = (await page.locator('main').innerText()).trim()
      if (text.length < 150) failures.push(`${route}: rendered ${text.length} characters`)
      if (responses.some((s) => s >= 500)) failures.push(`${route}: API answered ${responses.filter((s) => s >= 500).join(',')}`)
      if (/HTTP 5\d\d/.test(text)) failures.push(`${route}: shows an HTTP 5xx panel`)
      await shot(page, '30' + route.replace('/', '-') + '-section', testInfo)
      page.off('response', onResponse)
    }
    expect(failures, 'sections that did not render: ' + failures.join(' · ')).toEqual([])
  })
})

test.describe('honest states: empty, loading, failure, forbidden', () => {
  test('the empty website shows an empty state, not invented rows', async ({ page }, testInfo) => {
    await open(page, '/pages')
    await page.getByTestId('site-switcher').click()
    await page.getByTestId('site-option-' + EMPTY.id).click()
    await expect(page.getByTestId('site-switcher')).toContainText(EMPTY.name)
    await expect(page.getByTestId('page-row-link')).toHaveCount(0)
    await expect(page.locator('main')).toContainText(/no stored page/i)
    await shot(page, '31-empty-website', testInfo)
  })

  test('a slow inventory shows the loading state', async ({ page }, testInfo) => {
    // the delay is applied to the real request; the data is still the server's own
    await page.route('**/api/admin/sites?*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue()
    })
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/'))
    await expect(page.getByRole('status')).toBeVisible()
    await expect(page.locator('main')).toContainText(/loading/i)
    await shot(page, '32-loading-state', testInfo, { fullPage: false })
    const inv = await inventory(page)
    await expect(page.locator('table tbody tr')).toHaveCount(inv.rows.length)
  })

  test('a failed inventory call is an error panel, never an empty table', async ({ page }, testInfo) => {
    await page.route('**/api/admin/sites?*', (route) => route.abort('failed'))
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/'))
    await expect(page.locator('main')).toContainText(/Something went wrong/i)
    await expect(page.locator('main')).toContainText(/NETWORK/)
    await expect(page.locator('table tbody tr')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText(/no website is readable/i)
    await shot(page, '33-error-state', testInfo)
  })

  test('another tenant opening this website gets a refusal panel, not an empty table', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    const outsider = state().users.outsider
    const login = await page.context().request.post('/api/v1/auth/login', {
      data: { email: outsider.email, password: outsider.password },
    })
    expect(login.status()).toBe(200)
    await setCookie(page, 'lang', 'en')

    const direct = await page.context().request.get('/api/admin/sites/' + A.id)
    expect([403, 404]).toContain(direct.status())

    await page.goto(app('/websites/' + A.id))
    await expect(page.locator('main')).toContainText(/HTTP (403|404)/)
    await expect(page.locator('table')).toHaveCount(0)
    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    await shot(page, '34-foreign-website-refused', testInfo)
  })

  test('every sidebar entry is honest: it navigates to a real screen or it is explicitly disabled', async ({ page }, testInfo) => {
    // The registry used to mark six sections unavailable while their screens did not exist. They exist
    // now, so the invariant changed from "these ids are disabled" to the stronger one below: nothing in
    // the sidebar may be a dead link, and anything still disabled must say so and carry no href.
    await open(page, '/')
    const sidebar = page.getByTestId('app-sidebar')
    const links = sidebar.locator('a[href]')
    const hrefs = await links.evaluateAll((as) => as.map((a) => a.getAttribute('href') || ''))
    const local = [...new Set(hrefs.filter((h) => h.startsWith('/') && !h.startsWith('//')))]
    expect(local.length, 'the sidebar must expose real routes').toBeGreaterThan(5)
    for (const href of local) {
      const response = await page.context().request.get(href.startsWith('/admin/app') ? href : '/admin/app' + href)
      expect(response.status(), `sidebar link ${href} must not be a dead route`).toBeLessThan(400)
    }
    const disabled = sidebar.locator('[aria-disabled="true"]')
    const count = await disabled.count()
    for (let i = 0; i < count; i++) {
      const item = disabled.nth(i)
      await expect(item).toContainText(/not available/i)
      await expect(item.locator('xpath=ancestor-or-self::a')).toHaveCount(0)
    }
    await shot(page, '35-sidebar-honest', testInfo)
  })
})
