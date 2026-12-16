/**
 * The integration sections that UI-F1 / UI-F2 landed on this branch: reports, redirects, Google
 * Search Console, IndexNow and the GitHub App.
 *
 * None of them has credentials or an App installation here, so the acceptance question is not
 * "does it show numbers" but "does it say exactly what is missing and refuse to invent a number".
 * The redirects screen has a 501 stub behind it and must say so instead of rendering an empty table
 * that looks like "no rules".
 *
 * Note for the owner: `lib/nav.ts` still marks `redirects` and `reports` as `available: false`, and
 * `google` / `indexnow` / `github` are not in the registry at all — the routes exist and render, but
 * the sidebar does not link them (asserted in 05-sections.spec.ts).
 */
import { expect, test, type Page } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

async function open(page: Page, route: string, opts: { allow?: string[] } = {}) {
  const errors: string[] = []
  const onResponse = (res: import('@playwright/test').Response) => {
    const url = res.url()
    if (!url.includes('/api/') || res.status() < 500) return
    // a documented stub is not a crash; everything else is
    if ((opts.allow || []).some((prefix) => url.includes(prefix))) return
    errors.push(res.status() + ' ' + url.replace(state().baseURL, ''))
  }
  page.on('response', onResponse)
  test.info().annotations.push({ type: 'network', description: 'observing ' + route })
  await setCookie(page, 'lang', 'en')
  await page.goto(app(route))
  await expect(page.getByTestId('app-sidebar')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  return errors
}

/** A screen must not answer a broken request with an "empty" story. */
async function expectNoServerError(page: Page, errors: string[]) {
  await expect(page.locator('main')).not.toContainText(/Something went wrong/i)
  expect(errors, 'unexpected server errors: ' + errors.join(' · ')).toEqual([])
}

test.describe('integration sections show what is missing, never a number', () => {
  test('reports: needs credentials, and says out loud that no number is rendered', async ({ page }, testInfo) => {
    const errors = await open(page, '/reports')
    const main = page.locator('main')
    await expect(main).toContainText(/needs credentials/i)
    await expect(main).toContainText(/no Google service account is configured/i)
    await expect(main).toContainText(/No provider number is rendered while the state is not ok/i)
    await expectNoServerError(page, errors)
    await shot(page, '41-reports-needs-credentials', testInfo)
  })

  test('redirects: the 501 stub is shown as an unimplemented API, not as "no rules"', async ({ page }, testInfo) => {
    // the 501 on /api/v1/redirects is the product's declared answer, not a crash: allow it here
    const errors = await open(page, '/redirects', { allow: ['/api/v1/redirects'] })
    const main = page.locator('main')
    await expect(main).toContainText(/501/)
    await expect(main).toContainText(/NOT_IMPLEMENTED/)
    await expect(main).toContainText(/Not implemented in this API/i)
    // and the part that IS implemented (links + pages) is still shown from real data
    await expect(main).toContainText(/What the product does implement/i)
    await expectNoServerError(page, errors)
    await shot(page, '42-redirects-501-stub', testInfo)
  })

  test('google search console: names the missing service account, no metric', async ({ page }, testInfo) => {
    const errors = await open(page, '/google')
    const main = page.locator('main')
    await expect(main).toContainText(/needs credentials/i)
    await expect(main).toContainText(/gsc_service_account/)
    await expect(main).toContainText(/No provider number is rendered while the state is not ok/i)
    // the API answers 409 for the report it would need; the screen must not show a zero instead
    const report = await page.context().request.get(`/api/v1/integrations/search-console/report?site=${state().sites.a.id}`)
    expect(report.status()).toBe(409)
    await expectNoServerError(page, errors)
    await shot(page, '43-google-needs-credentials', testInfo)
  })

  test('indexnow: names the missing key and keeps submit disabled behind it', async ({ page }, testInfo) => {
    const errors = await open(page, '/indexnow')
    const main = page.locator('main')
    await expect(main).toContainText(/needs credentials/i)
    await expect(main).toContainText(/indexnow_key/)
    const verify = await page.context().request.get(`/api/v1/integrations/indexnow/verify?site=${state().sites.a.id}`)
    expect(verify.status()).toBe(409)
    await expectNoServerError(page, errors)
    await shot(page, '44-indexnow-needs-credentials', testInfo)
  })

  test('github app: not configured, zero installations, and no token anywhere on screen', async ({ page }, testInfo) => {
    const errors = await open(page, '/github')
    const main = page.locator('main')
    await expect(main).toContainText(/Not configured on this server/i)
    await expect(main).toContainText(/Installations\s*0/)
    await expect(main).toContainText(/browser never holds one/i)

    const api = await page.context().request.get('/api/v1/github/installations')
    const body = (await api.json()) as { configured: boolean; rows: unknown[] }
    expect(body.configured).toBe(false)
    expect(body.rows).toEqual([])
    // no private key, token or JWT is exposed by the API either
    expect(JSON.stringify(body)).not.toMatch(/private_key|-----BEGIN|installationToken|jwt/i)
    await expectNoServerError(page, errors)
    await shot(page, '45-github-not-configured', testInfo)
  })
})
