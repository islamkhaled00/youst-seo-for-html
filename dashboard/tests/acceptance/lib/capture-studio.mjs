/**
 * Evidence capture for the Content Studio, from a running product instance.
 *
 * This is not a test: it opens the studio the way a reviewer does (sign in, pick the page, click)
 * and writes the screenshots owner review asks for — full studio, focus mode, Arabic, English,
 * dark, and an expanded finding — into `docs/ui-evidence/studio/`.
 *
 *   STUDIO_URL=http://127.0.0.1:4296 node tests/acceptance/lib/capture-studio.mjs
 *
 * It reads the disposable credentials and ids that `global-setup` provisioned in
 * `E:/tmp/uif3-data/acceptance-state.json`; it never reads the owner's account. Run
 * `npm run test:acceptance` first (the last run leaves the data dir and the disposable sites).
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const DATA = path.resolve(process.env.UIF3_DATA || 'E:/tmp/uif3-data')
const BASE = process.env.STUDIO_URL || 'http://127.0.0.1:4296'
const OUT = path.resolve(process.cwd(), '..', 'docs', 'ui-evidence', 'studio')
const APP = '/admin/app'

const stateFile = path.join(DATA, 'acceptance-state.json')
if (!fs.existsSync(stateFile)) {
  console.error('No acceptance state at ' + stateFile + ' — run `npm run test:acceptance` first.')
  process.exit(1)
}
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const owner = state.users.owner
const siteId = state.sites.a.id
const pageId = state.pages.h1.id
const studio = `${BASE}${APP}/studio/${siteId}/${pageId}`

fs.mkdirSync(OUT, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' })
const page = await context.newPage()

const shot = async (name) => {
  await page.waitForTimeout(350)
  await page.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 70, animations: 'disabled', caret: 'hide' })
  console.log('shot', name)
}

const setLang = async (lang) => {
  await page.getByTestId('lang-switch').click()
  await page.getByTestId(lang === 'ar' ? 'lang-ar' : 'lang-en').click()
  await page.waitForFunction((want) => document.documentElement.lang === want, lang)
  await page.waitForTimeout(250)
}

// sign in through the product's own form
await page.goto(`${BASE}${APP}/sign-in`)
await page.getByTestId('sign-in-email').fill(owner.email)
await page.getByTestId('sign-in-password').fill(owner.password)
await page.getByTestId('sign-in-submit').click()
await page.waitForURL((url) => !url.pathname.includes('sign-in'), { timeout: 30_000 })

await page.goto(studio)
await page.getByTestId('studio-screen').waitFor({ state: 'visible', timeout: 30_000 })
await page.locator('.rm-studio-content').waitFor({ state: 'visible', timeout: 30_000 })

// the analysis runs on open; wait for the inspector's three groups rather than a fixed sleep
await page.getByTestId('studio-findings').waitFor({ state: 'visible', timeout: 60_000 }).catch(() => {
  console.warn('findings did not render — capture continues, the groups may be empty for this draft')
})
await page.waitForTimeout(600)

await setLang('ar')
await shot('01-studio-full-ar-light')

await setLang('en')
await shot('02-studio-full-en-light')

// an expanded finding: id, current value, explanation, suggested fix
const toggle = page.getByTestId('studio-finding-toggle').first()
if (await toggle.count()) {
  await toggle.click()
  await shot('03-studio-finding-expanded-en')
}

await page.getByTestId('theme-switch').click()
await page.getByTestId('theme-dark').click()
await page.waitForTimeout(400)
await shot('04-studio-full-en-dark')

await page.getByTestId('studio-toggle-focus').click()
await page.getByTestId('studio-screen').waitFor({ state: 'visible' })
await page.waitForTimeout(400)
await shot('05-studio-focus-en-dark')

await setLang('ar')
await shot('06-studio-focus-ar-dark')

await page.getByTestId('studio-toggle-focus').click()
await page.getByTestId('theme-switch').click()
await page.getByTestId('theme-light').click()
await page.waitForTimeout(300)

console.log('evidence written to', OUT)
await browser.close()
