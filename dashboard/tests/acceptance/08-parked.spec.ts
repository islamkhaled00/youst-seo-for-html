/**
 * Sections that are not implemented in this integration.
 *
 * These tests are written but marked `test.fixme`: they document the acceptance behaviour the
 * screens must have, name the session that owns them, and make the gap countable in every run
 * (Playwright reports them as "skipped/fixme", never as a pass).
 *
 * Owner sessions:
 *   • reports, and the Google Search Console / IndexNow *screens* — session UI-3
 *     (`hermes/ui-reports`). Commit e260a06 "park the reports/integrations feature set until its
 *     types compile" removed those routes from the build; `lib/nav.ts` lists `reports` as
 *     `available: false` and there is no `/reports` route in this branch.
 *   • redirects — no `redirects` route or feature exists in this branch (the API permission
 *     `redirect.manage` exists, the screen does not); it is listed as `available: false` in
 *     `lib/nav.ts`. No owning session published a branch for it.
 *
 * These are not silently skipped: they run as fixme and are listed in the acceptance report.
 */
import { expect, test } from '@playwright/test'
import { app, setCookie, state } from './lib/env'

test.use({ storageState: state().states.owner })

test.describe('not implemented yet (fixme)', () => {
  test.fixme('reports screen renders a report from GET /api/v1/integrations/* (owner: UI-3)', async ({ page }) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/reports'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // expected once UI-3 lands the parked feature set: a table of opportunities/positions with the
    // provider's state shown, and needs_credentials (not a fake chart) when GSC is unconfigured
    await expect(page.locator('main')).toContainText(/needs_credentials|opportunit/i)
  })

  test.fixme('Google Search Console screen shows its setup state (owner: UI-3)', async ({ page }) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/integrations/search-console'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('main')).toContainText(/needs_credentials|service account/i)
  })

  test.fixme('IndexNow submit/verify is exposed with its setup state (owner: UI-3)', async ({ page }) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/integrations/indexnow'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('main')).toContainText(/key/i)
  })

  test.fixme('redirects screen lists and edits 301/302/410 rules (owner: unassigned)', async ({ page }) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/redirects'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('main')).toContainText(/redirect/i)
  })
})
