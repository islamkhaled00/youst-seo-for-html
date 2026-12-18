/**
 * STUDIO-6 · items 2 and 3 — the sign-in layout, and the form doing real work.
 *
 * Item 2: the owner saw the eye over the password text in Arabic and in English. The cause was
 * physical, not logical: the input reserved `padding: 12px` on both sides while the control sat 4px
 * from the field's inline-end edge, so in RTL the first characters ran underneath it (measured
 * overlap 15px, gap −9px). These assertions measure the actual boxes and fail if the two ever
 * overlap again, at 1440 and at 390, in both directions.
 *
 * Item 3: no cookie is injected anywhere in this file. The password is typed into the real input,
 * the server's own answer decides, and the session is read back from the browser's cookie jar.
 */
import { expect, test, type Page } from '@playwright/test'
import { app, loginViaApi, setCookie, shot, state } from './lib/env'

const MIN_GAP = 8

/** Geometry of the field's text box and the reveal control, straight from the rendered boxes. */
async function fieldGeometry(page: Page) {
  return page.evaluate(() => {
    const input = document.querySelector('[data-testid="sign-in-password"]') as HTMLInputElement
    const wrap = input.parentElement as HTMLElement
    const control = wrap.querySelector('button') as HTMLButtonElement
    const ir = input.getBoundingClientRect()
    const cr = control.getBoundingClientRect()
    const cs = getComputedStyle(input)
    const textBox = {
      start: ir.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth),
      end: ir.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth),
    }
    return {
      docDir: getComputedStyle(document.documentElement).direction,
      lang: document.documentElement.lang,
      wrapperDir: getComputedStyle(wrap).direction,
      paddingInlineEnd: cs.paddingInlineEnd,
      input: { x: Math.round(ir.x), width: Math.round(ir.width), height: Math.round(ir.height) },
      control: { x: Math.round(cr.x), width: Math.round(cr.width), y: Math.round(cr.y) },
      textBox: { start: Math.round(textBox.start), end: Math.round(textBox.end) },
      gap: Math.round(cr.left - textBox.end),
      overlap: Math.round(Math.max(0, Math.min(cr.right, textBox.end) - Math.max(cr.left, textBox.start))),
      controlLabel: control.getAttribute('aria-label'),
    }
  })
}

test.describe('sign-in layout', () => {
  for (const lang of ['ar', 'en'] as const) {
    for (const width of [1440, 390] as const) {
      test('the reveal control never overlaps the password text · ' + lang + ' · ' + width, async ({ page }, testInfo) => {
        await page.context().clearCookies()
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await page.goto(app('/sign-in'))
        await setCookie(page, 'lang', lang)
        await page.reload()
        await expect(page.getByTestId('sign-in-form')).toBeVisible()

        const geo = await fieldGeometry(page)

        expect(geo.lang).toBe(lang)
        expect(geo.docDir).toBe(lang === 'ar' ? 'rtl' : 'ltr')
        // the field is Latin-ordered, so the wrapper states LTR and the control is at its real end
        expect(geo.wrapperDir).toBe('ltr')
        expect(geo.paddingInlineEnd, 'one shared token sets the reserve').toBe('36px')
        expect(geo.overlap, 'text under the control: ' + JSON.stringify(geo)).toBe(0)
        expect(geo.gap, 'gap between text box and control: ' + JSON.stringify(geo)).toBeGreaterThanOrEqual(MIN_GAP)

        // the control is inside the field's box, not floating outside it
        expect(geo.control.x).toBeGreaterThan(geo.input.x)
        expect(geo.control.x + geo.control.width).toBeLessThanOrEqual(geo.input.x + geo.input.width)

        // the control speaks the page's language
        expect(geo.controlLabel).toBe(lang === 'ar' ? 'إظهار كلمة المرور' : 'Show password')

        // and it sits on the field's inline-end, which for this LTR field is its right edge
        const fieldRight = geo.input.x + geo.input.width
        expect(fieldRight - (geo.control.x + geo.control.width)).toBeLessThanOrEqual(6)

        await shot(page, 'studio6-signin-layout-' + lang + '-' + width, testInfo)
      })
    }
  }

  test('the page holds one helper sentence and one lockup — not three of the first', async ({ page }) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await setCookie(page, 'lang', 'en')
    await page.reload()

    await expect(page.getByTestId('sign-in-form')).toBeVisible()
    const body = await page.locator('body').innerText()
    const helper = body.match(/Sign in with your RankMadar account\./g) || []
    expect(helper.length, 'the same helper sentence used to print three times').toBe(1)

    await expect(page.getByTestId('brand-lockup')).toHaveCount(1)
    // the mark and the form are one column: the lockup sits directly above the card
    const gap = await page.evaluate(() => {
      const lock = document.querySelector('[data-testid="brand-lockup"]')!.getBoundingClientRect()
      const card = document.querySelector('[data-testid="sign-in-card"]')!.getBoundingClientRect()
      return { dx: Math.abs(lock.left - card.left), dy: Math.round(card.top - lock.bottom) }
    })
    expect(gap.dx, 'the mark and the form share a left edge').toBeLessThanOrEqual(2)
    expect(gap.dy, 'and sit a few pixels apart, not across the page').toBeLessThan(120)
  })
})

test.describe('sign-in · the real form', () => {
  test('a wrong password is refused, shows the server reason, and leaves no session', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await setCookie(page, 'lang', 'en')
    await page.reload()

    const owner = state().users.owner
    await page.getByTestId('sign-in-email').fill(owner.email)
    await page.getByTestId('sign-in-password').fill('this-is-not-the-password')
    await page.getByTestId('sign-in-submit').click()

    const error = page.getByTestId('sign-in-error')
    await expect(error).toBeVisible()
    await expect(error).toContainText(/Wrong email or password/i)
    await expect(error).toContainText('401')
    await expect(error).toContainText('EBADCREDENTIALS')

    // still on the sign-in screen, and the browser holds no session cookie
    await expect(page).toHaveURL(/\/sign-in/)
    const cookies = await page.context().cookies()
    expect(cookies.find((c) => c.name === 'rm_sid'), 'a refused attempt must not issue a session').toBeFalsy()

    await shot(page, 'studio6-signin-refused', testInfo)
  })

  test('the reveal control toggles the field and says so in both languages', async ({ page }) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await setCookie(page, 'lang', 'en')
    await page.reload()

    const field = page.getByTestId('sign-in-password')
    const reveal = page.getByTestId('password-reveal')
    await expect(field).toHaveAttribute('type', 'password')
    await expect(reveal).toHaveAttribute('aria-label', 'Show password')
    await expect(reveal).toHaveAttribute('aria-pressed', 'false')

    await reveal.click()
    await expect(field).toHaveAttribute('type', 'text')
    await expect(reveal).toHaveAttribute('aria-label', 'Hide password')
    await expect(reveal).toHaveAttribute('aria-pressed', 'true')

    await reveal.click()
    await expect(field).toHaveAttribute('type', 'password')

    await setCookie(page, 'lang', 'ar')
    await page.reload()
    await expect(page.getByTestId('password-reveal')).toHaveAttribute('aria-label', 'إظهار كلمة المرور')
    await page.getByTestId('password-reveal').click()
    await expect(page.getByTestId('password-reveal')).toHaveAttribute('aria-label', 'إخفاء كلمة المرور')
  })

  test('the right password lands in the app, and signing out ends the session for good', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await setCookie(page, 'lang', 'en')
    await page.reload()

    const owner = state().users.owner
    await page.getByTestId('sign-in-email').fill(owner.email)
    await page.getByTestId('sign-in-password').fill(owner.password)
    await page.getByTestId('sign-in-submit').click()

    await expect(page.getByTestId('app-sidebar')).toBeVisible({ timeout: 30_000 })
    await expect(page).toHaveURL(/\/admin\/app\/?$/)

    const session = (await page.context().cookies()).find((c) => c.name === 'rm_sid')
    expect(session, 'the server must issue its session cookie').toBeTruthy()
    expect(session!.httpOnly).toBe(true)

    // the server confirms the session the form produced
    const me = await page.context().request.get('/api/v1/auth/me')
    expect(((await me.json()) as { user: { email: string } | null }).user?.email).toBe(owner.email)
    await shot(page, 'studio6-signin-signed-in', testInfo)

    // sign out through the product's own control
    await page.getByTestId('user-menu').click()
    await page.getByRole('menuitem', { name: /Sign out/i }).click()
    await page.getByRole('button', { name: /^Sign out$/i }).click()

    await expect(page).toHaveURL(/\/sign-in/, { timeout: 20_000 })
    const after = await page.context().cookies()
    expect(after.find((c) => c.name === 'rm_sid'), 'the cookie must be cleared').toBeFalsy()

    const meAfter = await page.context().request.get('/api/v1/auth/me')
    const afterBody = (await meAfter.json().catch(() => ({}))) as { user?: unknown }
    expect(meAfter.status() === 200 ? afterBody.user : null, 'and revoked on the server').toBeNull()

    // a direct internal URL now bounces to sign-in, carrying where the visitor wanted to go
    await page.goto(app('/revisions'))
    await expect(page).toHaveURL(/\/sign-in/)
    const url = new URL(page.url())
    expect(url.searchParams.get('redirect')).toContain('/revisions')
    await expect(page.getByTestId('sign-in-form')).toBeVisible()
    await shot(page, 'studio6-signin-after-signout', testInfo)
  })

  test('signing in from a direct internal URL returns the visitor to that URL', async ({ page }) => {
    await page.context().clearCookies()
    await page.goto(app('/revisions'))
    await expect(page).toHaveURL(/\/sign-in/)

    const owner = state().users.owner
    await page.getByTestId('sign-in-email').fill(owner.email)
    await page.getByTestId('sign-in-password').fill(owner.password)
    await page.getByTestId('sign-in-submit').click()

    await expect(page).toHaveURL(new RegExp(app('/revisions').replace(/\//g, '\\/')), { timeout: 30_000 })
    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    // the form is gone, so the password is not left in the DOM
    await expect(page.getByTestId('sign-in-password')).toHaveCount(0)
  })
})

test('the sign-in screen does not scroll sideways at 390', async ({ page }) => {
  await page.context().clearCookies()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(app('/sign-in'))
  await expect(page.getByTestId('sign-in-form')).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})
