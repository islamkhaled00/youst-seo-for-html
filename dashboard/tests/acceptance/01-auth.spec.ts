/**
 * Authentication: an anonymous visitor is sent to the real sign-in screen, the session is obtained
 * through `POST /api/v1/auth/login` inside the test setup (never by typing a password into the UI),
 * and signing out ends the session on the server as well as in the browser.
 */
import { expect, test } from '@playwright/test'
import { app, loginViaApi, setCookie, shot } from './lib/env'

test.describe('authentication', () => {
  test('an unauthenticated visitor is rejected and redirected to sign-in', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await page.goto(app('/pages'))

    // the guard is the server's answer: /api/v1/auth/me says there is no session
    await expect(page).toHaveURL(/\/sign-in/)
    const url = new URL(page.url())
    expect(url.searchParams.get('redirect')).toContain('/pages')

    await expect(page.getByTestId('sign-in-form')).toBeVisible()
    await expect(page.getByTestId('sign-in-email')).toBeVisible()
    await expect(page.getByTestId('sign-in-password')).toBeVisible()
    await shot(page, '01-sign-in-rtl', testInfo)
  })

  test('the session comes from POST /api/v1/auth/login and the token stays in an HttpOnly cookie', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await expect(page.getByTestId('sign-in-form')).toBeVisible()

    const session = await loginViaApi(page)
    expect(session.csrf).toBeTruthy()

    await page.goto(app('/'))
    await expect(page.getByTestId('app-sidebar')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const cookies = await page.context().cookies()
    const sid = cookies.find((c) => c.name === 'yse_sid')
    expect(sid, 'the product must issue its own session cookie').toBeTruthy()
    expect(sid!.httpOnly, 'the session cookie must be HttpOnly (the bundle never reads it)').toBe(true)

    // nothing token-shaped was parked in web storage by the login
    const storage = await page.evaluate(() => ({ local: JSON.stringify(localStorage), session: JSON.stringify(sessionStorage) }))
    expect(storage.local).not.toMatch(/yse_sid|csrf|bearer/i)
    expect(storage.session).not.toMatch(/yse_sid|csrf|bearer/i)

    // and the server confirms the session it just issued
    const me = await page.context().request.get('/api/v1/auth/me')
    const body = (await me.json()) as { user: { email: string } | null; websites: unknown[] }
    expect(body.user?.email).toBe(session.email)
    expect(body.websites.length).toBeGreaterThan(1)
    await shot(page, '02-dashboard-after-api-login', testInfo)
  })

  test('signing out revokes the session on the server, not just in the UI', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await loginViaApi(page)
    await page.goto(app('/'))
    await expect(page.getByTestId('app-sidebar')).toBeVisible()

    const out = await page.context().request.post('/api/v1/auth/logout')
    expect(out.status()).toBe(200)

    const me = await page.context().request.get('/api/v1/auth/me')
    expect(((await me.json()) as { user: unknown }).user).toBeNull()

    await page.goto(app('/'))
    await expect(page).toHaveURL(/\/sign-in/)
    await expect(page.getByTestId('sign-in-form')).toBeVisible()
    await shot(page, '03-sign-out-redirects-to-sign-in', testInfo)
  })

  test('the sign-out dialog signs out and the protected screen is refused afterwards', async ({ page }, testInfo) => {
    await page.context().clearCookies()
    await page.goto(app('/sign-in'))
    await setCookie(page, 'lang', 'en')
    await loginViaApi(page)
    await page.goto(app('/'))
    await expect(page.getByTestId('app-sidebar')).toBeVisible()

    await page.getByTestId('user-menu').click()
    await expect(page.getByRole('menuitem', { name: /sign out/i })).toBeVisible()
    await shot(page, '04-user-menu', testInfo)
    await page.getByRole('menuitem', { name: /sign out/i }).click()
    await page.getByTestId('confirm-sign-out').click()

    await expect(page).toHaveURL(/\/sign-in/)
    const me = await page.context().request.get('/api/v1/auth/me')
    expect(((await me.json()) as { user: unknown }).user).toBeNull()

    // a fresh navigation cannot resurrect the view from client state
    await page.goto(app('/websites'))
    await expect(page).toHaveURL(/\/sign-in/)
  })
})
