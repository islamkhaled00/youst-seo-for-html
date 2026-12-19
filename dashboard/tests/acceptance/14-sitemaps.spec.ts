/**
 * STUDIO-6 · item 5 — the sitemap screen has to say where each host comes from.
 *
 * The owner saw `madeinegyptgate.com` on the sitemaps screen while `robots.txt` pointed at
 * `127.0.0.1:4180`, and five pages reported as excluded. Traced, the divergence is real and has
 * three sources, none of them the same value:
 *
 *   · the documents (`sitemap.xml`, the `Sitemap:` line in `robots.txt`) are built from the
 *     *website record's* base URL — `baseUrlFor()` reads the record first (`server/integrations.mjs`);
 *   · the settings endpoint stores its own `baseUrl` (`https://madeinegyptgate.com/` on the demo,
 *     left over from another client's site), which the record silently overrides;
 *   · every excluded page is excluded for a third reason altogether: the `<link rel="canonical">`
 *     inside that page's own file names yet another host (`nileplast.example`).
 *
 * The screen used to print one badge labelled "Base URL" that came from the settings view, which is
 * why it disagreed with the document right next to it. It now prints the document host and the
 * settings host separately, with their sources, and flags the override. These assertions fail if
 * the screen ever goes back to showing one unlabelled value.
 */
import { expect, test } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a
const B = state().sites.b

type SitemapBody = {
  websiteId: string
  baseUrl: string | null
  count: number
  excluded: { url: string | null; reason: string }[]
}
type RobotsBody = { settings: { sitemaps?: string[] }; text: string | null }

const hostOf = (value: string) => String(value).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')

async function values(page: Parameters<typeof setCookie>[0], siteId: string) {
  const sitemap = (await (await page.context().request.get('/api/v1/integrations/sitemap?websiteId=' + siteId)).json()) as SitemapBody
  const robots = (await (await page.context().request.get('/api/v1/integrations/robots?websiteId=' + siteId)).json()) as RobotsBody
  const settings = (await (await page.context().request.get('/api/v1/websites/' + siteId + '/settings')).json()) as {
    settings: { baseUrl: string }
  }
  return { sitemap, robots, settings }
}

test.describe('sitemaps · provenance of every host', () => {
  test('the document host, the settings host and the robots line are shown as three different facts', async ({ page }, testInfo) => {
    await page.goto(app('/'))
    await setCookie(page, 'rankmadar.site', A.id)
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/sitemaps'))
    await expect(page.getByTestId('sitemap-hosts')).toBeVisible()

    const { sitemap, robots, settings } = await values(page, A.id)
    expect(sitemap.baseUrl, 'the island demo site must have an absolute origin').toBeTruthy()

    const hosts = page.getByTestId('sitemap-hosts')
    // the value the two documents are actually built from
    await expect(hosts).toContainText(sitemap.baseUrl!.replace(/\/+$/, ''))
    // the value the settings screen stores — different value, different label, different source
    await expect(hosts).toContainText(settings.settings.baseUrl.replace(/\/+$/, ''))
    await expect(hosts).toContainText(/GET \/api\/v1\/websites/)
    // and the robots Sitemap line, verbatim
    await expect(hosts).toContainText(String(robots.settings.sitemaps?.[0] || ''))
    expect(robots.settings.sitemaps?.[0], 'the robots line is built from the document host').toBe(
      sitemap.baseUrl!.replace(/\/+$/, '') + '/sitemap.xml',
    )

    const diverging = hostOf(settings.settings.baseUrl) !== hostOf(sitemap.baseUrl || '')
    if (diverging) {
      await expect(hosts.getByTestId('sitemap-settings-overridden'), 'an ignored override must be labelled').toBeVisible()
      await expect(page.getByTestId('sitemap-host-verdict')).toContainText(/differ|ignored/i)
    } else {
      await expect(page.getByTestId('sitemap-settings-overridden')).toHaveCount(0)
      await expect(page.getByTestId('sitemap-host-verdict')).toContainText(/agree/i)
    }

    // the exclusion count on screen is the API's count, and every reason is spelled out
    const sitemapCard = page.locator('[data-testid="sitemap-raw"], [data-testid="sitemap-reload"]').first()
    await expect(sitemapCard).toBeVisible()
    for (const row of sitemap.excluded) {
      await expect(page.locator('body'), row.reason + ' must be visible as a reason').toContainText(row.reason)
    }
    if (sitemap.excluded.some((row) => row.reason === 'canonicalised_elsewhere')) {
      // the divergence is explained by the page's own canonical tag, not by a setting
      await expect(page.getByTestId('sitemap-reason-canonical')).toContainText(/canonical/i)
    }

    await shot(page, 'studio6-sitemaps-provenance', testInfo, { fullPage: true })
  })

  test('a website whose hosts agree shows no override badge and a non-empty sitemap', async ({ page }) => {
    await page.goto(app('/'))
    await setCookie(page, 'rankmadar.site', B.id)
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/sitemaps'))
    await expect(page.getByTestId('sitemap-hosts')).toBeVisible()

    const { sitemap, settings } = await values(page, B.id)
    expect(hostOf(settings.settings.baseUrl)).toBe(hostOf(sitemap.baseUrl || ''))
    await expect(page.getByTestId('sitemap-settings-overridden')).toHaveCount(0)
    await expect(page.getByTestId('sitemap-host-verdict')).toContainText(/agree/i)
    await expect(page.getByText('URLs in the sitemap')).toBeVisible()
    // the control site is the proof that the machinery works: the host was the problem, not the builder
    expect(sitemap.count, 'a site whose canonicals match its host must produce entries').toBeGreaterThan(0)
  })

  test('correcting the stored override removes the warning; the documents keep their own host', async ({ page }, testInfo) => {
    await page.goto(app('/'))
    await setCookie(page, 'rankmadar.site', A.id)
    await setCookie(page, 'lang', 'en')

    const before = await values(page, A.id)

    // The fix is a write through the product's own settings endpoint — not an edit of the JSON on
    // disk. It is applied here to a disposable instance; global setup made this data dir.
    const put = await page.context().request.put('/api/v1/websites/' + A.id + '/settings', {
      headers: { 'x-csrf-token': state().users.owner.csrf },
      data: { baseUrl: before.sitemap.baseUrl!.replace(/\/+$/, '') },
    })
    expect(put.status(), 'PUT /api/v1/websites/:id/settings must accept the corrected value').toBe(200)

    const after = await values(page, A.id)
    expect(hostOf(after.settings.settings.baseUrl), 'the stored override now names this site').toBe(
      hostOf(after.sitemap.baseUrl || ''),
    )
    expect(after.sitemap.baseUrl, 'the documents keep the host they already had').toBe(before.sitemap.baseUrl)
    expect(after.robots.settings.sitemaps?.[0], 'and the robots line does not move').toBe(before.robots.settings.sitemaps?.[0])

    await page.goto(app('/sitemaps'))
    await expect(page.getByTestId('sitemap-hosts')).toBeVisible()
    await expect(page.getByTestId('sitemap-settings-overridden')).toHaveCount(0)
    await expect(page.getByTestId('sitemap-host-verdict')).toContainText(/agree/i)
    await shot(page, 'studio6-sitemaps-corrected', testInfo, { fullPage: true })

    // the remaining exclusions are the pages' own canonicals, and the screen still says so
    if (after.sitemap.excluded.length) {
      await expect(page.getByTestId('sitemap-reason-canonical')).toBeVisible()
    }
  })
})
