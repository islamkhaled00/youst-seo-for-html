/**
 * STUDIO-7 — integrations and redirects on the acceptance product.
 *
 * These assertions are about surfaces the previous build did not have:
 *   • the redirects screen manages real rules, and the public resolver answers them without a session;
 *   • the schema preview is generated and explicitly not saved;
 *   • the sitemap screen names the source of the base URL, and every exclusion carries a reason;
 *   • Search Console offers the query × page dimension and one setup message plus its action;
 *   • the GitHub screen is state-driven and hides the pull-request form until it has prerequisites.
 */
import { expect, test, request } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a
const owner = state().users.owner
const csrf = { 'x-csrf-token': owner.csrf }

test.describe('STUDIO-7 integrations', () => {
  test('redirects: create, list and resolve without a session; another site does not see it', async ({ page }, testInfo) => {
    const created = await page.context().request.post(`/api/v1/websites/${A.id}/redirects`, {
      headers: csrf,
      data: { from: '/acceptance-old', to: '/about/', status: 301 },
    })
    expect([201, 409]).toContain(created.status())
    const gone = await page.context().request.post(`/api/v1/websites/${A.id}/redirects`, {
      headers: csrf,
      data: { from: '/acceptance-gone', status: 410 },
    })
    expect([201, 409]).toContain(gone.status())

    const list = await page.context().request.get(`/api/v1/websites/${A.id}/redirects`)
    expect(list.status()).toBe(200)
    const rules = (await list.json()) as { rules: { from: string; status: number }[] }
    expect(rules.rules.some((r) => r.from === '/acceptance-old' && r.status === 301)).toBeTruthy()
    expect(rules.rules.some((r) => r.from === '/acceptance-gone' && r.status === 410)).toBeTruthy()

    // A fresh request context carries no cookie: the resolver is public, like a crawler.
    const anonymousCtx = await request.newContext({ baseURL: state().baseURL })
    const anonymous = await anonymousCtx.get(`/__redirects?site=${A.id}&path=/acceptance-old`, { maxRedirects: 0 })
    expect(anonymous.status(), 'the resolver answers the 301 itself').toBe(301)
    expect(anonymous.headers()['location']).toBe('/about/')
    await anonymousCtx.dispose()

    // The same path on the second website has no rule.
    const otherCtx = await request.newContext({ baseURL: state().baseURL })
    const other = await otherCtx.get(`/__redirects?site=${state().sites.b.id}&path=/acceptance-old&format=json`)
    expect(other.status()).toBe(404)
    await otherCtx.dispose()

    await setCookie(page, 'lang', 'en')
    await page.goto(app('/redirects'))
    await expect(page.getByTestId('redirects-table')).toContainText('/acceptance-old')
    await shot(page, '60-redirects-table', testInfo)
  })

  test('schema preview: preview and saved block are labelled separately and nothing is written', async ({ page }, testInfo) => {
    const pageId = state().pages.products.id
    const res = await page.context().request.post(`/api/v1/websites/${A.id}/pages/${pageId}/schema/preview`, {
      headers: csrf,
      data: {},
    })
    expect(res.status()).toBe(200)
    const body = (await res.json()) as { wrote: boolean; preview: unknown; saved: unknown; source: { generator: string } }
    expect(body.wrote).toBe(false)
    expect(body.source.generator).toContain('buildSchema')
    expect(body.preview).toBeTruthy()

    await setCookie(page, 'lang', 'en')
    await page.goto(app('/schema'))
    await page.getByTestId('schema-preview-page').click()
    await page.getByRole('option').first().click()
    await page.getByTestId('schema-preview-run').click()
    await expect(page.getByTestId('schema-preview-generated')).toContainText('@context')
    await expect(page.getByTestId('schema-preview-saved')).toBeVisible()
    await shot(page, '61-schema-preview', testInfo)
  })

  test('sitemap: the base URL names its source and every exclusion names its reason', async ({ page }, testInfo) => {
    const res = await page.context().request.get(`/api/v1/integrations/sitemap?websiteId=${A.id}`)
    expect(res.status()).toBe(200)
    const body = (await res.json()) as { baseUrl: string; baseUrlSource: string; excluded: { url: string; reason: string }[] }
    expect(body.baseUrl).toContain('nileplast.example')
    expect(['site_settings', 'website_record', 'server_config']).toContain(body.baseUrlSource)
    for (const row of body.excluded) expect(row.reason, `${row.url} needs a reason`).toBeTruthy()

    const robots = await page.context().request.get(`/api/v1/integrations/robots?websiteId=${A.id}`)
    expect(robots.status()).toBe(200)
    expect(((await robots.json()) as { baseUrlSource: string }).baseUrlSource).toBe(body.baseUrlSource)

    // The documents themselves, with no session cookie.
    const xml = await page.context().request.get(`/sitemap.xml?site=${A.id}`, { headers: { cookie: '' } })
    expect(xml.status()).toBe(200)
    expect(xml.headers()['content-type']).toContain('application/xml')
    const txt = await page.context().request.get(`/robots.txt?site=${A.id}`, { headers: { cookie: '' } })
    expect(txt.status()).toBe(200)
    expect(await txt.text()).toMatch(/User-agent: \*/)

    await setCookie(page, 'lang', 'en')
    await page.goto(app('/sitemaps'))
    await expect(page.getByTestId('sitemap-hosts')).toContainText('source')
    await shot(page, '62-sitemaps-provenance', testInfo)
  })

  test('Search Console: query × page is offered, and a credential state is one message plus its action', async ({ page }, testInfo) => {
    for (const dimension of ['query', 'page', 'querypage']) {
      const res = await page.context().request.get(`/api/v1/integrations/opportunities?websiteId=${A.id}&dimension=${dimension}`)
      expect(res.status(), `${dimension} must be accepted`).toBe(409)
      const body = (await res.json()) as { state: string; dimension: string }
      expect(body.state).toBe('needs_credentials')
      expect(body.dimension).toBe(dimension === 'querypage' ? 'queryPage' : dimension)
    }

    await setCookie(page, 'lang', 'ar')
    await page.goto(app('/google'))
    await expect(page.getByText('الاستعلامات × الصفحات').first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'إعداد Search Console' }).first()).toBeVisible()
    await shot(page, '63-google-querypage', testInfo)
  })

  test('GitHub: the screen is state-driven, and the PR form is hidden without prerequisites', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await page.goto(app('/github'))
    await expect(page.getByTestId('github-steps')).toBeVisible()
    await expect(page.getByText('تطبيق GitHub').first()).toBeVisible()
    await expect(page.getByTestId('github-pr-blocked')).toBeVisible()
    await expect(page.getByRole('button', { name: 'افتح طلب السحب' })).toHaveCount(0)
    await shot(page, '64-github-state', testInfo)
  })
})
