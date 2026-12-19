/**
 * Shared helpers for the UI-F3 acceptance specs.
 *
 * The specs never invent data: every value they assert comes from the disposable product
 * instance that `global-setup.ts` provisioned, and every screenshot is written to
 * `docs/ui-evidence/acceptance/`.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Page, TestInfo } from '@playwright/test'

export const DATA_DIR = path.resolve(process.env.UIF3_DATA || 'E:/tmp/uif3-data')
export const REPO_ROOT = path.resolve(process.cwd(), '..')
export const EVIDENCE_DIR = path.join(REPO_ROOT, 'docs', 'ui-evidence', 'acceptance')

export type SiteSummary = {
  id: string
  name: string
  root: string
  pages: { url: string; id: string; locale: string | null; headings: number }[]
}

export type RuntimeState = {
  baseURL: string
  pluginURL: string
  dataDir: string
  sites: {
    a: SiteSummary
    b: SiteSummary
    foreign: SiteSummary
    empty: SiteSummary
    write: { root: string }
  }
  orgs: { a: string; foreign: string }
  users: Record<'owner' | 'viewer' | 'outsider', { email: string; password: string; csrf: string }>
  pages: {
    h1: { url: string; id: string }
    noH1: { url: string; id: string }
    home: { url: string; id: string }
    products: { url: string; id: string }
    foreign: { url: string; id: string }
    /** never analysed and `noindex`: the audit must report both facts at once */
    neverAnalysed: { url: string; id: string; title: string }
  }
  states: Record<'owner' | 'viewer' | 'outsider', string>
}

let cached: RuntimeState | null = null

export function state(): RuntimeState {
  if (!cached) {
    const file = path.join(DATA_DIR, 'acceptance-state.json')
    if (!fs.existsSync(file)) throw new Error('acceptance state missing — global setup did not run: ' + file)
    cached = JSON.parse(fs.readFileSync(file, 'utf8')) as RuntimeState
  }
  return cached
}

/** The dashboard is mounted at /admin/app (vite `base`, server/admin.mjs SPA_PREFIX). */
export const APP_BASE = '/admin/app'
export function app(pathname = '') {
  return APP_BASE + (pathname.startsWith('/') || pathname === '' ? pathname : '/' + pathname)
}

/** A browser with no session at all (the state a first visitor has). */
export const anonymous = { cookies: [], origins: [] } as const

/**
 * Evidence screenshots are JPEG on purpose: the repository should not grow by tens of megabytes
 * for a dozen full-page captures, and the screens are legible at q=72.
 */
export async function shot(page: Page, name: string, testInfo?: TestInfo, opts: { fullPage?: boolean } = {}) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  const file = path.join(EVIDENCE_DIR, name + '.jpg')
  await page.screenshot({
    path: file,
    type: 'jpeg',
    quality: 62,
    fullPage: opts.fullPage !== false,
    animations: 'disabled',
    caret: 'hide',
  })
  if (testInfo) await testInfo.attach(name, { path: file, contentType: 'image/jpeg' })
  return file
}

/** The document's own direction, straight from the rendered DOM. */
export async function direction(page: Page) {
  return page.evaluate(() => ({
    attr: document.documentElement.getAttribute('dir'),
    computed: getComputedStyle(document.documentElement).direction,
    lang: document.documentElement.lang,
    bodyDir: getComputedStyle(document.body).direction,
  }))
}

/** Horizontal overflow: a layout that scrolls sideways on a phone is a broken layout. */
export async function overflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement
    const viewport = doc.clientWidth
    // RTL layouts overflow to the LEFT, so `right > width` alone would miss them.
    const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .map((el) => {
        const r = el.getBoundingClientRect()
        return { el, left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }
      })
      .filter((r) => r.width > 0 && (r.right > viewport + 2 || r.left < -2))
      .slice(0, 6)
      .map((r) => ({
        tag: r.el.tagName.toLowerCase(),
        cls: (r.el.className || '').toString().slice(0, 80),
        left: r.left,
        right: r.right,
        width: r.width,
      }))
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: viewport,
      overflow: doc.scrollWidth - viewport,
      offenders,
    }
  })
}

/** Set one of the dashboard's own cookies (lang / dir / vite-ui-theme / rankmadar.site). */
export async function setCookie(page: Page, name: string, value: string) {
  const url = new URL(page.url() === 'about:blank' ? state().baseURL : page.url())
  await page.context().addCookies([{ name, value, domain: url.hostname, path: '/', expires: -1 }])
}

/** Sign in through the product's own API and let the cookie land in the browser context. */
export async function loginViaApi(page: Page, role: 'owner' | 'viewer' | 'outsider' = 'owner') {
  const user = state().users[role]
  const res = await page.context().request.post('/api/v1/auth/login', {
    data: { email: user.email, password: user.password },
  })
  if (res.status() !== 200) throw new Error(`login failed for ${user.email}: ${res.status()} ${await res.text()}`)
  const body = (await res.json()) as { csrf: string | null }
  return { ...user, csrf: body.csrf }
}

/** The API request helper bound to the signed-in context (same cookie jar as the page). */
export async function getJson<T = unknown>(page: Page, url: string) {
  const res = await page.context().request.get(url)
  return { status: res.status(), body: (await res.json()) as T }
}

/** Copy of the head/title of a page that is reachable by URL only (`not-available` sections). */
export async function headingText(page: Page) {
  return page.locator('h1, [data-testid="page-title"], header h1').first().innerText().catch(() => '')
}
