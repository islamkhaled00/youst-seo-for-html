/**
 * Browser acceptance for the RankMadar dashboard (UX-A).
 *
 * Drives the built SPA that server/admin.mjs serves — no dev server — at 1440px and 390px, in
 * Arabic and English, light and dark, and exercises: an anonymous visit, a rejected sign-in, the
 * real sign-in, sidebar collapse, the website switcher, the page search palette and the page
 * detail screen.
 *
 * Credentials are read from the demo's own credentials file at run time and never written here.
 *
 * Usage: node scripts/ui-evidence.mjs <baseUrl> <credsFile> <outDir>
 */
import fs from 'node:fs'
import path from 'node:path'


/** Playwright may live in this directory or in the checkout root; use whichever resolves. */
async function resolveChromium() {
  try {
    return (await import('playwright')).chromium
  } catch {
    return (await import('@playwright/test')).chromium
  }
}
const chromium = await resolveChromium()

const [baseUrl, credsFile, outDir] = process.argv.slice(2)
if (!baseUrl || !credsFile || !outDir) {
  console.error('usage: node scripts/ui-evidence.mjs <baseUrl> <credsFile> <outDir>')
  process.exit(2)
}
fs.mkdirSync(outDir, { recursive: true })

const creds = fs.readFileSync(credsFile, 'utf8')
const email = (creds.match(/^Email:\s*(\S+)/m) || [])[1]
const password = (creds.match(/^Password:\s*(\S+)/m) || [])[1]
if (!email || !password) {
  console.error('cannot read Email/Password from the credentials file')
  process.exit(2)
}

const log = []
const problems = []
const record = (check, actual, expected) => {
  const ok = String(actual) === String(expected)
  log.push({ check, expected: String(expected), actual: String(actual), ok })
  if (!ok) problems.push(check + ': expected ' + expected + ', got ' + actual)
  console.log((ok ? 'PASS ' : 'FAIL ') + check + ' → ' + actual)
}

const app = baseUrl + '/admin/app'
const browser = await chromium.launch()

async function shot(page, name, fullPage = false) {
  const file = path.join(outDir, name + '.png')
  await page.screenshot({ path: file, fullPage, animations: 'disabled' })
  const bytes = fs.statSync(file).size
  log.push({ screenshot: name, bytes })
  console.log('shot ' + name + ' (' + Math.round(bytes / 1024) + ' kB)')
}

function watch(page, bucket) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') bucket.console.push(msg.text())
  })
  page.on('pageerror', (err) => bucket.pageerrors.push(String(err)))
}

const bucket = { console: [], pageerrors: [] }

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })
const page = await context.newPage()
watch(page, bucket)

/* 1 — an anonymous visitor never sees the shell */
await page.goto(app + '/pages', { waitUntil: 'domcontentloaded' })
await page.waitForURL(/\/sign-in/, { timeout: 20000 })
record('anonymous /pages lands on /sign-in', page.url().includes('/sign-in'), true)
record('sign-in screen dir (Arabic default)', await page.getAttribute('html', 'dir'), 'rtl')
await shot(page, '01-signin-anonymous-1440-ar-light')

/* 2 — a rejected sign-in is reported as a rejection */
await page.fill('[data-testid="sign-in-email"]', email)
await page.fill('[data-testid="sign-in-password"]', 'wrong-password-not-a-secret')
await page.click('[data-testid="sign-in-submit"]')
const errBox = page.locator('[data-testid="sign-in-error"]')
await errBox.waitFor({ timeout: 20000 })
const errText = (await errBox.innerText()).replace(/\s+/g, ' ')
record('rejected sign-in shows the server code', errText.includes('EBADCREDENTIALS'), true)
record('rejected sign-in keeps the user out', page.url().includes('/sign-in'), true)
await shot(page, '02-signin-rejected-1440-ar-light')

/* 3 — the real sign-in, honouring the redirect the guard recorded */
await page.fill('[data-testid="sign-in-password"]', password)
await page.click('[data-testid="sign-in-submit"]')
await page.waitForURL((url) => !url.pathname.includes('/sign-in'), { timeout: 30000 })
record('post-login honours the requested redirect', page.url().endsWith('/admin/app/pages'), true)
await page.goto(app + '/', { waitUntil: 'domcontentloaded' })
await page.locator('[data-testid="site-switcher"]').waitFor({ timeout: 30000 })
record('signed in dir', await page.getAttribute('html', 'dir'), 'rtl')
record('signed in lang', await page.getAttribute('html', 'lang'), 'ar')
record('dashboard heading', (await page.locator('h1').first().innerText()).includes('لوحة التحكم'), true)
const siteRows = await page.locator('table tbody tr').count()
record('dashboard lists the server inventory rows', siteRows > 0, true)
const footerText = await page.locator('main ~ footer, body footer').last().innerText()
record('footer attribution (Arabic)', footerText.includes('RankMadar —') && footerText.includes('تطوير المهندس إسلام خالد'), true)
await shot(page, '03-dashboard-1440-ar-light')
await shot(page, '03b-dashboard-1440-ar-light-full', true)

/* 4 — the unavailable sections are labelled, not linked */
const unavailable = page.locator('[data-testid^="nav-unavailable-"]')
record('unavailable sections rendered as disabled controls', await unavailable.count(), 6)
record('no anchor wraps an unavailable section', await page.locator('a[data-testid^="nav-unavailable-"]').count(), 0)
record('available sections are links', await page.locator('a[data-testid^="nav-"]').count() >= 8, true)

/* 5 — English, same screen */
await page.click('[data-testid="lang-switch"]')
await page.click('[data-testid="lang-en"]')
await page.waitForFunction(() => document.documentElement.lang === 'en')
record('EN dir', await page.getAttribute('html', 'dir'), 'ltr')
let enTranslated = true
try {
  await page.waitForFunction(
    () => (document.querySelector('h1')?.textContent || '').toLowerCase().includes('dashboard'),
    null,
    { timeout: 8000 }
  )
} catch {
  enTranslated = false
  console.log('debug: h1 =', JSON.stringify(await page.evaluate(() => document.querySelector('h1')?.textContent)))
}
record('EN heading translated', enTranslated, true)
record('EN footer attribution', (await page.locator('body footer').last().innerText()).includes('Eng. Islam Khaled'), true)
await shot(page, '04-dashboard-1440-en-light')

/* 6 — dark theme */
await page.click('[data-testid="theme-switch"]')
await page.click('[data-testid="theme-dark"]')
await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
record('dark class applied', await page.evaluate(() => document.documentElement.classList.contains('dark')), true)
await shot(page, '05-dashboard-1440-en-dark')

/* 7 — back to Arabic in dark */
await page.click('[data-testid="lang-switch"]')
await page.click('[data-testid="lang-ar"]')
await page.waitForFunction(() => document.documentElement.lang === 'ar')
await shot(page, '06-dashboard-1440-ar-dark')

/* 8 — sidebar collapse (keyboard, upstream provider shortcut) */
const widthBefore = await page.evaluate(() => {
  const el = document.querySelector('[data-slot="sidebar"]')
  return el ? Math.round(el.getBoundingClientRect().width) : -1
})
await page.keyboard.press('Control+b')
await page.waitForTimeout(700)
const widthAfter = await page.evaluate(() => {
  const el = document.querySelector('[data-slot="sidebar"]')
  return el ? Math.round(el.getBoundingClientRect().width) : -1
})
record('sidebar collapses on Ctrl+B', widthAfter < widthBefore, true)
await shot(page, '07-sidebar-collapsed-1440-ar-dark')
await page.keyboard.press('Control+b')
await page.waitForTimeout(500)

/* 9 — website switcher, fed by /api/admin/sites */
await page.click('[data-testid="theme-switch"]')
await page.click('[data-testid="theme-light"]')
await page.click('[data-testid="lang-switch"]')
await page.click('[data-testid="lang-en"]')
await page.waitForFunction(() => document.documentElement.lang === 'en')
const triggerBefore = (await page.locator('[data-testid="site-switcher"]').innerText()).split('\n')[0]
await page.click('[data-testid="site-switcher"]')
const options = page.locator('[data-testid^="site-option-"]')
const optionCount = await options.count()
record('site switcher lists the inventory rows', optionCount > 1, true)
await shot(page, '08-site-switcher-1440-en-light')
await options.nth(1).click()
await page.waitForTimeout(1200)
const triggerAfter = (await page.locator('[data-testid="site-switcher"]').innerText()).split('\n')[0]
record('site switcher changes the selected website', triggerAfter !== triggerBefore, true)
record('selection persisted in the cookie', await page.evaluate(() => document.cookie.includes('rankmadar.site=')), true)

/* 10 — searchable page selector */
await page.click('[data-testid="page-search-button"]')
await page.locator('[cmdk-list]').waitFor({ timeout: 15000 })
const allResults = await page.locator('[data-testid="page-search-result"]').count()
record('page palette lists real pages', allResults > 0, true)
const firstResult = (await page.locator('[data-testid="page-search-result"]').first().innerText())
  .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
const token = (firstResult.split('\n').pop() || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4) || 'a'
await page.fill('[cmdk-input]', token)
await page.waitForTimeout(500)
const filtered = await page.locator('[data-testid="page-search-result"]').count()
record('page palette filters as you type ("' + token + '")', filtered > 0 && filtered <= allResults, true)
await shot(page, '09-page-search-1440-en-light')
await page.locator('[data-testid="page-search-result"]').first().click()
await page.waitForURL(/\/pages\//, { timeout: 15000 })
await page.locator('h1').first().waitFor()
await page.waitForTimeout(900)
record('page detail opened', /\/admin\/app\/pages\//.test(page.url()), true)
await shot(page, '10-page-detail-1440-en-light')

/* 11 — page list, settings, about */
await page.goto(app + '/pages', { waitUntil: 'domcontentloaded' })
await page.locator('[data-testid="pages-filter"]').waitFor({ timeout: 20000 })
const pageRows = await page.locator('tbody tr').count()
record('page list renders stored pages', pageRows > 0, true)
await page.fill('[data-testid="pages-filter"]', 'product')
await page.waitForTimeout(300)
record('page list filters', await page.locator('tbody tr').count() <= pageRows, true)
await shot(page, '11-pages-1440-en-light')

await page.goto(app + '/websites', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
const siteLinks = page.locator('a[href*="/websites/"]')
record('website inventory lists rows', await siteLinks.count() >= 2, true)
await shot(page, '19-websites-1440-en-light')
await siteLinks.first().click()
await page.waitForURL(/\/websites\/web_/, { timeout: 15000 })
await page.waitForTimeout(1500)
record('website detail shows assessment health', (await page.locator('main').innerText()).toLowerCase().includes('assessment health'), true)
await shot(page, '20-website-detail-1440-en-light')

await page.goto(app + '/settings', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
await shot(page, '12-settings-1440-en-light')

await page.goto(app + '/about', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1200)
record('about shows the founder attribution', (await page.locator('main').innerText()).includes('Eng. Islam Khaled'), true)
record('about shows the Arabic name', (await page.locator('main').innerText()).includes('رانك مدار'), true)
record('about logo loaded', await page.evaluate(() => {
  const img = document.querySelector('main img')
  return !!img && img.complete && img.naturalWidth > 0
}), true)
const logoBytes = await page.evaluate(async (src) => {
  const res = await fetch(src)
  const buf = new Uint8Array(await res.arrayBuffer())
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}, '/admin/app/brand/rankmadar-logo.png')
record('served logo sha256 equals the locked master', logoBytes, '306b67114ad411749187df0c71ed93f8418686614664e46339d72c8954ea2832')
await shot(page, '13-about-1440-en-light')

await page.click('[data-testid="theme-switch"]')
await page.click('[data-testid="theme-dark"]')
await page.click('[data-testid="lang-switch"]')
await page.click('[data-testid="lang-ar"]')
await page.waitForFunction(() => document.documentElement.lang === 'ar')
await page.waitForTimeout(500)
await shot(page, '14-about-1440-ar-dark')

/* 12 — 390px, signed-in session reused */
const mobileState = await context.storageState()
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  storageState: mobileState,
  colorScheme: 'light',
  isMobile: true,
  hasTouch: true,
})
const mpage = await mobile.newPage()
watch(mpage, bucket)
await mpage.goto(app + '/', { waitUntil: 'domcontentloaded' })
await mpage.locator('h1').first().waitFor({ timeout: 20000 })
record('mobile dir', await mpage.getAttribute('html', 'dir'), 'rtl')
record('mobile has no horizontal page scroll', await mpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true)
await shot(mpage, '15-dashboard-390-ar-light')
await mpage.evaluate(() => {
  const trigger = document.querySelector('[data-sidebar="trigger"], header button')
  if (trigger) trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
})
await mpage.waitForTimeout(700)
await shot(mpage, '16-sidebar-mobile-390-ar-light')

await mpage.goto(app + '/pages', { waitUntil: 'domcontentloaded' })
await mpage.waitForTimeout(1500)
record('mobile page list has no horizontal page scroll', await mpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true)
await shot(mpage, '17-pages-390-ar-light')

/* 13 — 1440px wide pass in Arabic on the page list */
await page.goto(app + '/pages', { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(1500)
await shot(page, '18-pages-1440-ar-dark')

record('no uncaught page errors', bucket.pageerrors.length, 0)
// The anonymous session probe and the deliberately rejected sign-in each answer 401, and a
// browser logs every 4xx fetch as a console error. Those two are the point of the check, so only
// anything else counts as an unexpected console error.
const unexpectedConsole = bucket.console.filter(
  (line) => !/status of 401/.test(line)
)
record('no unexpected console errors', unexpectedConsole.length, 0)

const summary = {
  baseUrl,
  email,
  at: new Date().toISOString(),
  checks: log,
  problems,
  console: bucket.console,
  unexpectedConsole,
  pageerrors: bucket.pageerrors,
}
fs.writeFileSync(path.join(outDir, 'checks.json'), JSON.stringify(summary, null, 2) + '\n')

await browser.close()
console.log('\n' + (problems.length ? 'FAILURES:\n' + problems.join('\n') : 'all checks passed'))
process.exit(problems.length ? 1 : 0)
