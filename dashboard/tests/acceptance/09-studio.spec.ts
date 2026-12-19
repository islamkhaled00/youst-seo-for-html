/**
 * The Content Studio (`/studio/$siteId/$pageId`) inside the dashboard.
 *
 * Everything asserted here is either a property of the screen itself (width bounds, focus mode,
 * group order, direction) or an argument the screen sent to the product API. The publish call is
 * stubbed in this spec on purpose: no build in this branch serves
 * `POST /api/v1/pages/:pageId/content` yet (docs/STUDIO-CONTRACTS.md §1 is STUDIO-2's side), so the
 * spec proves the request the UI makes and that the panel renders the server's `written`, `region`
 * and `backup` verbatim — without writing an HTML file from a test.
 */
import { expect, test, type Page } from '@playwright/test'
import { app, direction, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const SITE = state().sites.a.id
const PAGE = state().pages.h1.id
const STUDIO = `/studio/${SITE}/${PAGE}`

async function openStudio(page: Page) {
  await page.goto(app(STUDIO))
  await expect(page.getByTestId('studio-screen')).toBeVisible()
  await expect(page.locator('.rm-studio-content')).toBeVisible()
}

test.describe('content studio', () => {
  test('the inspector resizes with the keyboard inside 300px and 45%', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await openStudio(page)

    const handle = page.getByTestId('studio-resize-handle')
    const inspector = page.getByTestId('studio-inspector')
    const workspace = (await page.getByTestId('studio-workspace').boundingBox())!.width
    const max = Math.floor(workspace * 0.45)

    await expect(handle).toHaveAttribute('aria-valuemin', '300')
    await expect(handle).toHaveAttribute('aria-valuemax', String(max))

    // Home and End are the contract's bounds, in pixels the layout actually took.
    await handle.focus()
    await page.keyboard.press('Home')
    await expect(handle).toHaveAttribute('aria-valuenow', '300')
    expect(Math.round((await inspector.boundingBox())!.width)).toBe(300)

    await page.keyboard.press('End')
    await expect(handle).toHaveAttribute('aria-valuenow', String(max))
    expect(Math.abs(Math.round((await inspector.boundingBox())!.width) - max)).toBeLessThanOrEqual(1)

    // One more step from the minimum, inwards: the width changes and stays inside the bounds.
    // The separator moves towards the document, which widens the inspector — leftwards in LTR,
    // rightwards in RTL, the same rule the keyboard handler implements.
    await page.keyboard.press('Home')
    await page.keyboard.press((await page.evaluate(() => document.documentElement.dir)) === 'rtl' ? 'ArrowRight' : 'ArrowLeft')
    const moved = Number(await handle.getAttribute('aria-valuenow'))
    expect(moved).toBeGreaterThan(300)
    expect(moved).toBeLessThanOrEqual(max)

    await shot(page, '17-studio-inspector-resized', testInfo)
  })

  test('focus mode hides the navigation and the inspector and restores them', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await openStudio(page)

    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    await expect(page.getByTestId('studio-inspector')).toBeVisible()

    await page.getByTestId('studio-toggle-focus').click()
    await expect(page.getByTestId('studio-screen')).toHaveAttribute('data-focus', 'on')
    await expect(page.getByTestId('app-sidebar')).toHaveCount(0)
    await expect(page.getByTestId('studio-inspector')).toHaveCount(0)
    // the toolbar is what focus mode keeps
    await expect(page.getByTestId('studio-toolbar')).toBeVisible()
    await shot(page, '18-studio-focus-mode', testInfo)

    await page.getByTestId('studio-toggle-focus').click()
    await expect(page.getByTestId('studio-screen')).toHaveAttribute('data-focus', 'off')
    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    await expect(page.getByTestId('studio-inspector')).toBeVisible()
  })

  test('findings render problems → improvements → good, each expandable with its facts', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await openStudio(page)

    const editor = page.locator('.rm-studio-content')
    await editor.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' نص إضافي يكتبه اختبار القبول في مسودة الاستوديو ليحللها المحرك.')

    await page.getByTestId('studio-analyse').click()
    await expect(page.getByTestId('studio-findings')).toBeVisible({ timeout: 40_000 })

    const groups = page.locator('[data-testid="studio-findings"] [data-group]')
    const order = await groups.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-group')))
    expect(order).toEqual(['problems', 'improvements', 'good'])

    const first = page.getByTestId('studio-finding').first()
    await first.getByTestId('studio-finding-toggle').click()
    await expect(first.getByTestId('studio-fact-check')).toBeVisible()
    await expect(first.getByTestId('studio-fact-current')).toBeVisible()
    await expect(first.getByTestId('studio-fact-explanation')).toBeVisible()
    await expect(first.getByTestId('studio-fact-fix')).toBeVisible()
    // the check id is the engine's own id, not a label this screen invented
    const id = await first.getAttribute('data-check-id')
    expect(id && id.length > 0).toBeTruthy()
    await expect(first.getByTestId('studio-fact-check')).toContainText(id!)

    await shot(page, '19-studio-findings', testInfo)
  })

  test('Arabic is RTL and English is LTR in the same studio screen', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'ar')
    await openStudio(page)
    const ar = await direction(page)
    expect(ar.lang).toBe('ar')
    expect(ar.attr).toBe('rtl')
    expect(ar.computed).toBe('rtl')

    await page.getByTestId('lang-switch').click()
    await page.getByTestId('lang-en').click()
    await expect.poll(async () => (await direction(page)).attr).toBe('ltr')
    const en = await direction(page)
    expect(en.lang).toBe('en')
    expect(en.computed).toBe('ltr')

    // the inspector stays on the inline end in both directions: its edge does not cross the document
    const inspector = (await page.getByTestId('studio-inspector').boundingBox())!
    const workspace = (await page.getByTestId('studio-workspace').boundingBox())!
    expect(inspector.x + inspector.width).toBeLessThanOrEqual(Math.round(workspace.x + workspace.width) + 1)

    await shot(page, '20-studio-english', testInfo)
  })

  test('publish posts the contract body and shows written, region and backup verbatim', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')

    let publishBody: Record<string, unknown> | null = null
    // The same path serves GET (the file's region + sha256 revision) and POST (publish). Only the
    // write is stubbed; the read must reach the server, or the screen has no revision to send.
    let fileRevision = ''
    page.on('response', async (response) => {
      if (response.request().method() !== 'GET' || !/\/api\/v1\/pages\/[^/]+\/content\?/.test(response.url())) return
      try {
        const body = (await response.json()) as { revision?: string }
        if (body.revision) fileRevision = body.revision
      } catch {
        /* not the region read */
      }
    })
    await page.route('**/api/v1/pages/*/content', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const body = route.request().postDataJSON() as Record<string, unknown> | null
      if (!body || body.html === undefined) {
        // the capability probe: an empty body. Contract rule 2 rejects it before any write.
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'EVALID', message: 'html is required' } }),
        })
        return
      }
      publishBody = body
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          written: true,
          revision: 'rev-studio-77',
          backup: '.bak/3f9c0d-2026-12-18T10:00:00Z.html',
          region: 'main',
          bytesBefore: 4211,
          bytesAfter: 4380,
          unchangedOutsideRegion: true,
        }),
      })
    })

    // A writable page for this contract: only /products/ carries `data-rm-region="main"` in the
    // disposable demo copy, so it is the one the GET/POST pair can read and publish.
    await page.goto(app(`/studio/${SITE}/${state().pages.products.id}`))
    await expect(page.getByTestId('studio-screen')).toBeVisible()
    await expect(page.locator('.rm-studio-content')).toBeVisible()
    await page.getByTestId('studio-publish').click()
    await expect(page.getByTestId('studio-publish-dialog')).toBeVisible()
    await page.getByTestId('studio-publish-confirm').click()

    const dialog = page.getByTestId('studio-publish-dialog')
    const result = dialog.getByTestId('studio-publish-result')
    await expect(result).toHaveAttribute('data-written', 'true')
    await expect(result).toContainText('.bak/3f9c0d-2026-12-18T10:00:00Z.html')
    await expect(result).toContainText('rev-studio-77')
    await expect(result).toContainText('main')
    await expect(page.getByTestId('studio-publish-status')).toContainText('main')

    expect(publishBody).not.toBeNull()
    const sent = publishBody as unknown as {
      html: string
      title: string
      ifMatch: string
      publish: boolean
      target: { kind: string; file: string; region: string }
    }
    expect(sent.publish).toBe(true)
    expect(sent.ifMatch).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(sent.ifMatch, 'publish compares against the file revision the GET reported').toBe(fileRevision)
    expect(sent.target.kind).toBe('static-html')
    expect(sent.target.file.length).toBeGreaterThan(0)
    expect(sent.target.region.length).toBeGreaterThan(0)
    expect(sent.html.length).toBeGreaterThan(0)

    await shot(page, '21-studio-publish-result', testInfo)
  })
})
