/**
 * Tenant isolation and permissions.
 *
 * A second, disposable organization exists (its own website, its own administrator). These tests
 * prove two different things:
 *
 *   • isolation — the other tenant's session can never read this organization's website or pages,
 *     in the UI (a refusal panel) or through the API (403/404, never a row);
 *   • permissions — a read-only role gets the server's 403 surfaced in the UI and nothing is
 *     written, instead of a silently empty screen or a successful-looking save.
 */
import { expect, test } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

const A = state().sites.a
const FOREIGN = state().sites.foreign

test.describe('the other tenant sees only its own data', () => {
  test.use({ storageState: state().states.outsider })

  test('its inventory holds one website and none of the first tenant\'s', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    const res = await page.context().request.get('/api/admin/sites?limit=100')
    expect(res.status()).toBe(200)
    const rows = ((await res.json()) as { rows: { id: string; name: string }[] }).rows
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(FOREIGN.id)

    await page.goto(app('/websites'))
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText(FOREIGN.name).first()).toBeVisible()
    await expect(page.getByText(A.name)).toHaveCount(0)
    await expect(page.locator('table tbody tr')).toHaveCount(1)
    await shot(page, '36-other-tenant-inventory', testInfo)
  })

  test('it cannot read the first tenant\'s pages, by id or by direct request', async ({ page }, testInfo) => {
    // direct API reads: refused, and the refusal carries no record
    for (const url of [
      `/api/v1/websites/${A.id}/pages`,
      `/api/v1/websites/${A.id}/pages/${state().pages.h1.id}`,
      `/api/v1/websites/${A.id}/pages/${state().pages.h1.id}/revisions`,
      `/api/admin/sites/${A.id}`,
    ]) {
      const res = await page.context().request.get(url)
      expect([403, 404], `${url} must not be readable by another tenant`).toContain(res.status())
      const body = await res.text()
      expect(body).not.toContain('مصنع النيل')
      expect(body).not.toContain(state().pages.h1.id)
    }

    // and a write attempt is refused too
    const put = await page.context().request.put(`/api/v1/websites/${A.id}/pages/${state().pages.h1.id}`, {
      headers: { 'x-csrf-token': state().users.outsider.csrf },
      data: { title: 'written by the wrong tenant' },
    })
    expect([403, 404]).toContain(put.status())

    // through the UI the page is a refusal panel, not an empty table
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/pages/' + state().pages.h1.id))
    await expect(page.locator('main')).toContainText(/HTTP (403|404)/)
    await expect(page.locator('main')).not.toContainText('مصنع النيل للبلاستيك')
    await shot(page, '37-other-tenant-page-refused', testInfo)
  })
})

test.describe('a read-only role gets the server\'s 403 in the UI', () => {
  test.use({ storageState: state().states.viewer })

  test('the viewer sees only its own website', async ({ page }) => {
    const res = await page.context().request.get('/api/admin/sites?limit=100')
    const rows = ((await res.json()) as { rows: { id: string }[] }).rows
    expect(rows.map((r) => r.id)).toEqual([A.id])
  })

  test('analysis and save are refused with 403, and nothing is written', async ({ page }, testInfo) => {
    const pageId = state().pages.h1.id
    const before = (await (await page.context().request.get(`/api/v1/websites/${A.id}/pages/${pageId}`)).json()) as {
      record: { title: string; version: number }
    }

    await page.goto(`/editor?site=${A.id}&page=${pageId}&lang=en`)
    await expect(page.locator('#ye-fields')).toBeVisible()

    // the editor runs the analysis on load; the role lacks `analysis.run`, so the server answers
    // 403 and the editor says so instead of showing a score it does not have
    await expect(page.locator('.ye-alert[data-kind="error"]')).toContainText(/forbidden|unauthorized|not allowed/i)
    const seoScore = await page.locator('[data-score="seo"] .ye-n').innerText()
    expect(seoScore.trim()).toBe('—')
    await shot(page, '38-viewer-analysis-403', testInfo)

    // a save is refused by the server (metadata.edit is not in the viewer role)
    await page.locator('#ye-title').fill('title the viewer may not save')
    await page.locator('[data-action="save"]').click()
    await expect(page.locator('.ye-alert[data-kind="error"]')).toContainText(/may not edit|unauthorized/i)
    await shot(page, '39-viewer-save-403', testInfo)

    // the record is untouched: the API still reports the earlier title and version
    const after = (await (await page.context().request.get(`/api/v1/websites/${A.id}/pages/${pageId}`)).json()) as {
      record: { title: string; version: number }
    }
    expect(after.record.title).toBe(before.record.title)
    expect(after.record.version).toBe(before.record.version)
    expect(after.record.title).not.toContain('viewer may not save')
  })
})
