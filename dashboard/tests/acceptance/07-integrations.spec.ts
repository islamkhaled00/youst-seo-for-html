/**
 * External integrations without credentials: the product must say "needs credentials" and must not
 * print a metric it does not have. The same run proves the two integrations that ARE configured —
 * robots.txt and sitemap.xml — are served from the stored pages.
 */
import { expect, test } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a

type Provider = { state: string; value: unknown; detail?: string; missing?: string[] }

test.describe('external integrations without credentials', () => {
  test('the integrations screen shows a setup state, never an invented metric', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/integrations'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const main = page.locator('main')
    await expect(main).toContainText(/GitHub App installations/i)
    await expect(main).toContainText(/No installation is recorded/i)
    await expect(main).toContainText(/not connected/i)
    // the honest explanation of what is missing, in the product's own words
    await expect(main).toContainText(/needs_credentials/)

    // no metric in the GitHub card: what is left after removing the endpoint it reads carries no digit
    const githubCard = page.locator('div.rounded-xl', { hasText: 'GitHub App installations' }).first()
    const cardText = (await githubCard.innerText()).replace(/\/api\/v1\/github\/installations/g, '')
    expect(cardText, 'an unconnected integration must not print a number').not.toMatch(/\d/)

    // the two documents that ARE configured are links to the product's own routes
    await expect(page.locator('a[href="/robots.txt"]')).toBeVisible()
    await expect(page.locator('a[href="/sitemap.xml"]')).toBeVisible()
    await shot(page, '40-integrations-setup-state', testInfo)
  })

  test('the status endpoint reports needs_credentials with a null value for every unconfigured provider', async ({ page }) => {
    const res = await page.context().request.get(`/api/v1/integrations/status?site=${A.id}`)
    expect(res.status()).toBe(200)
    const body = (await res.json()) as {
      providers: Record<'gsc' | 'psi' | 'indexnow', Provider>
      sitemap: { state: string; count: number }
      robots: { state: string }
    }

    for (const name of ['gsc', 'psi', 'indexnow'] as const) {
      const provider = body.providers[name]
      expect(provider.state, `${name} must report needs_credentials without credentials`).toBe('needs_credentials')
      expect(provider.value, `${name} must not carry a value`).toBeNull()
      expect(provider.missing?.length, `${name} must name what is missing`).toBeGreaterThan(0)
    }

    // the two integrations that need no third-party credential are actually working
    expect(body.sitemap.state).toBe('ok')
    // the never-analysed fixture carries `noindex`, so the sitemap lists the indexable pages
    // (one fewer than the stored pages) — STUDIO-7's exclusion rules, not a lost page
    expect(body.sitemap.count).toBe(A.pages.length - 1)
    expect(body.robots.state).toBe('ok')
  })

  test('every credentialed read answers 409 needs_credentials and no rows', async ({ page }) => {
    const reads = [
      `integrations/search-console/sites?site=${A.id}`,
      `integrations/search-console/report?site=${A.id}`,
      `integrations/vitals?site=${A.id}&url=https://nileplast.example/`,
      `integrations/opportunities?site=${A.id}`,
      `integrations/indexnow/verify?site=${A.id}`,
    ]
    for (const path of reads) {
      const res = await page.context().request.get('/api/v1/' + path)
      expect(res.status(), `${path} must answer 409 while unconfigured`).toBe(409)
      const body = (await res.json()) as Provider & { rows?: unknown[]; value?: unknown }
      expect(body.state).toBe('needs_credentials')
      expect(body.value ?? null).toBeNull()
      // no metric is smuggled into the "unavailable" answer
      expect(body.rows ?? []).toEqual([])
    }
  })

  test('robots.txt and sitemap.xml are the real documents built from the stored pages', async ({ page }) => {
    const sitemap = await page.context().request.get(`/sitemap.xml?site=${A.id}`)
    expect(sitemap.status()).toBe(200)
    const xml = await sitemap.text()
    // one <loc> per indexable stored page, all on the website's own base URL; the noindex
    // never-analysed fixture is excluded (and the exclusion is reported by /integrations/status)
    expect(xml.match(/<loc>/g)?.length).toBe(A.pages.length - 1)
    expect(xml).toContain('https://nileplast.example/about/')

    const robots = await page.context().request.get(`/robots.txt?site=${A.id}`)
    expect(robots.status()).toBe(200)
    expect(await robots.text()).toContain('Sitemap: https://nileplast.example/sitemap.xml')
  })
})
