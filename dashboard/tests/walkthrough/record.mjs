#!/usr/bin/env node
/**
 * Walkthrough recording — one continuous, human-paced, Arabic RTL video of the Content Studio
 * journey, against its OWN disposable instance.
 *
 *   cd dashboard && node tests/walkthrough/record.mjs
 *
 * The journey is the reader's, not a test's: anonymous sign-in page → type the disposable owner's
 * credentials → pages list → «تحرير» on the `/products/` page (the one carrying
 * `data-rm-region="main"`) → type a distinctive Arabic sentence into a paragraph → «معاينة الصفحة»
 * → close the preview → «نشر المتن» → confirm «نشر» → open the published page from the
 * provisioned site.
 *
 * What it reuses, unchanged: `tests/acceptance/lib/provision.mjs` — the same function
 * `global-setup.ts` calls — creates a disposable organization, disposable site copies and the
 * product server (`server/m2.mjs`). Every path and port is overridden below so this run can never
 * collide with a running acceptance suite or the owner's demo (E:/youst-demo is only read).
 *
 * The disposition is 1280x800 with `recordVideo`; Playwright writes one .webm per page, so the
 * whole walkthrough — including the published page — happens in the same tab. `server/m2.mjs`
 * does not serve static site files, so the published page is opened from a throwaway read-only
 * static server bound to the provisioned site root.
 *
 * Writes:
 *   docs/ui-evidence/studio-final/walkthrough-<shortsha>.webm
 *   docs/ui-evidence/studio-final/walkthrough-<shortsha>-poster.png     (640x400, ffmpeg)
 *   docs/ui-evidence/studio-final/walkthrough-01..06-*.png              (1280x800 key frames)
 *
 * `WALKTHROUGH_SHA` overrides the short sha used in the file names; by default it is `git
 * rev-parse --short HEAD` of this worktree.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DASHBOARD = path.resolve(HERE, '../..')
const REPO = path.resolve(DASHBOARD, '..')
const APP = '/admin/app'

/* ------------------------------------------------------------------ isolation */
// `provision.mjs` reads these at import time, hence the dynamic imports below.
process.env.UIF3_DATA = process.env.UIF3_DATA || 'E:/tmp/sa-walkthrough-data'
process.env.UIF3_PORT = process.env.UIF3_PORT || '4591'
process.env.UIF3_PLUGIN_PORT = process.env.UIF3_PLUGIN_PORT || '4592'
process.env.UIF3_SITE = process.env.UIF3_SITE || 'E:/tmp/sa-walkthrough-site-a'
process.env.UIF3_SITE_2 = process.env.UIF3_SITE_2 || 'E:/tmp/sa-walkthrough-site-b'
process.env.UIF3_SITE_F = process.env.UIF3_SITE_F || 'E:/tmp/sa-walkthrough-site-x'
process.env.UIF3_SITE_W = process.env.UIF3_SITE_W || 'E:/tmp/sa-walkthrough-site-w'
process.env.UIF3_SITE_EMPTY = process.env.UIF3_SITE_EMPTY || 'E:/tmp/sa-walkthrough-site-empty'

const { provision, teardown } = await import('../acceptance/lib/provision.mjs')
const { chromium } = await import('@playwright/test')

const OUT = path.join(REPO, 'docs', 'ui-evidence', 'studio-final')
const SENTENCE = 'جملة التوثيق المرئي للنسخة النهائية ٢٠٢٦'
const FFMPEG = 'C:/Users/lenovo/AppData/Local/hermes/tools/ffmpeg-9.0.1-win32-x64/bin/ffmpeg.exe'
const FFPROBE = 'C:/Users/lenovo/AppData/Local/hermes/tools/ffmpeg-9.0.1-win32-x64/bin/ffprobe.exe'

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

function shortSha() {
  if (process.env.WALKTHROUGH_SHA) return process.env.WALKTHROUGH_SHA
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim()
  } catch {
    return 'local'
  }
}

/** Read-only static server for the provisioned site root — what serves the published page. */
function serveSite(root) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
  }
  const base = path.resolve(root)
  const server = http.createServer((req, res) => {
    try {
      let rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
      let file = path.resolve(base, '.' + rel)
      if (file !== base && !file.startsWith(base + path.sep)) {
        res.writeHead(403)
        return res.end('forbidden')
      }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404)
        return res.end('not found')
      }
      res.writeHead(200, {
        'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      })
      fs.createReadStream(file).pipe(res)
    } catch (e) {
      res.writeHead(500)
      res.end(String(e && e.message))
    }
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }))
  })
}

async function main() {
  const started = Date.now()
  const shorten = shortSha()
  fs.mkdirSync(OUT, { recursive: true })
  const videoTmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'rm-walkthrough-'))

  console.log('[walkthrough] sha', shorten)
  // The product server boots from a loaded disk; on a contended machine its first /healthz can
  // take longer than the 30s the shared provisioner waits. Provisioning is idempotent (it wipes
  // its own data dir and reclaims its own ports), so retry it rather than weaken that guard.
  let state = null
  let lastProvisionError = null
  for (let attempt = 1; attempt <= 3 && !state; attempt++) {
    try {
      state = await provision({ verbose: false })
    } catch (e) {
      lastProvisionError = e
      console.warn(`[walkthrough] provision attempt ${attempt} failed: ${e.message}`)
      await teardown().catch(() => {})
      await new Promise((r) => setTimeout(r, 2000))
    }
  }
  if (!state) throw lastProvisionError || new Error('provisioning failed')
  const owner = state.users.owner
  const site = state.sites.a
  const products = state.pages.products
  if (!site?.id || !products?.id) throw new Error('provisioning did not produce the site/products page')
  console.log('[walkthrough] provisioned', state.baseURL, '· site', site.id, '· products page', products.id)

  const staticSite = await serveSite(site.root)
  console.log('[walkthrough] published page served from', staticSite.url, '(root', site.root + ')')
  if (!fs.existsSync(path.join(site.root, 'products', 'index.html'))) {
    throw new Error('the provisioned site has no products/index.html')
  }

  const browser = await chromium.launch()
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: videoTmp, size: { width: 1280, height: 800 } },
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    deviceScaleFactor: 1,
  })
  // Arabic is the product default (index.html ships lang="ar" dir="rtl"); pin the cookie too.
  await context.addCookies([{ name: 'lang', value: 'ar', domain: '127.0.0.1', path: '/' }])

  // Warm the server + SPA bundle on a throwaway page first: the recorded page's video starts the
  // moment the page exists, and on a cold server the sign-in form can take several seconds to
  // paint. The warm-up page's own video is discarded with the temp dir.
  const warm = await context.newPage()
  await warm.goto(`${state.baseURL}${APP}/pages`, { waitUntil: 'domcontentloaded' })
  await warm.getByTestId('sign-in-email').waitFor({ state: 'visible', timeout: 60_000 })
  await warm.close()

  const page = await context.newPage()
  const t0 = Date.now()
  const at = () => ((Date.now() - t0) / 1000).toFixed(1) + 's'
  const log = (...a) => console.log(`[walkthrough ${at()}]`, ...a)
  const wait = (ms) => page.waitForTimeout(ms)
  const shots = []
  const shot = async (name) => {
    const file = path.join(OUT, name)
    await page.screenshot({ path: file, type: 'png', animations: 'disabled', caret: 'hide' })
    shots.push(file)
    log('shot', name)
    return file
  }
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') pageErrors.push('console: ' + m.text())
  })

  let videoPath = null
  let posterPath = null
  let publishText = ''
  let publishedShowsSentence = false
  let result = null

  try {
    /* 1 ── sign-in page, Arabic RTL */
    log('sign-in page')
    // Ask for the pages list anonymously (what a reader does with a bookmark): the product
    // redirects to its own sign-in screen and returns to /pages after a successful login.
    await page.goto(`${state.baseURL}${APP}/pages`, { waitUntil: 'domcontentloaded' })
    await page.waitForURL(/\/sign-in/, { timeout: 30_000 })
    await page.getByTestId('sign-in-email').waitFor({ state: 'visible', timeout: 30_000 })
    await wait(1400)
    const dir = await page.evaluate(() => ({
      dir: document.documentElement.getAttribute('dir'),
      lang: document.documentElement.getAttribute('lang'),
    }))
    log('sign-in direction', JSON.stringify(dir))
    if (dir.dir !== 'rtl' || dir.lang !== 'ar') throw new Error('sign-in page is not Arabic RTL: ' + JSON.stringify(dir))
    await shot('walkthrough-01-sign-in-ar.png')

    /* 2 ── type the credentials at a human pace and submit */
    log('typing credentials')
    await page.getByTestId('sign-in-email').click()
    await page.getByTestId('sign-in-email').pressSequentially(owner.email, { delay: 32 })
    await wait(250)
    await page.getByTestId('sign-in-password').click()
    await page.getByTestId('sign-in-password').pressSequentially(owner.password, { delay: 34 })
    await wait(550)
    await page.getByTestId('sign-in-submit').click()
    await page.waitForURL(/\/pages/, { timeout: 30_000 })
    log('signed in →', new URL(page.url()).pathname)
    await page.getByTestId('page-row-link').first().waitFor({ state: 'visible', timeout: 30_000 })
    await wait(900)

    /* 3 ── pages list: scroll to the /products/ row and its «تحرير» */
    const productsEdit = page.locator(`[data-testid="page-row-edit"][href$="/${products.id}"]`)
    await productsEdit.waitFor({ state: 'visible', timeout: 20_000 })
    await productsEdit.scrollIntoViewIfNeeded()
    await wait(500)
    await productsEdit.hover()
    await wait(1100)
    const editLabel = (await productsEdit.innerText()).trim()
    log('row action for /products/:', JSON.stringify(editLabel))
    await shot('walkthrough-02-pages-list-ar.png')
    await wait(700)

    /* 4 ── click «تحرير» → the studio */
    await productsEdit.click()
    await page.waitForURL(new RegExp('/studio/' + site.id + '/' + products.id + '$'), { timeout: 30_000 })
    await page.getByTestId('studio-screen').waitFor({ state: 'visible', timeout: 30_000 })
    const editor = page.locator('.rm-studio-content')
    await editor.waitFor({ state: 'visible', timeout: 30_000 })
    await editor.locator('h1').waitFor({ state: 'visible', timeout: 30_000 })
    await page
      .getByTestId('studio-findings')
      .waitFor({ state: 'visible', timeout: 60_000 })
      .catch(() => log('findings panel did not render in time — continuing'))
    await wait(1800)
    log('studio open:', new URL(page.url()).pathname)

    /* 5 ── type a distinctive Arabic sentence into a paragraph */
    await editor.locator('p').nth(1).click()
    await page.keyboard.press('End')
    await wait(200)
    await page.keyboard.type(' ' + SENTENCE, { delay: 26 })
    await wait(400)
    const text = await editor.innerText()
    if (!text.includes(SENTENCE)) throw new Error('the draft sentence is not in the editor after typing')
    log('draft sentence typed')
    await wait(900)
    await shot('walkthrough-03-studio-draft-ar.png')

    /* 6 ── «معاينة الصفحة»: the draft inside the sandboxed page frame, held ~2s */
    log('opening the page preview')
    await page.getByTestId('studio-preview-open').click()
    await page.getByTestId('studio-preview-dialog').waitFor({ state: 'visible', timeout: 20_000 })
    const frame = page.frameLocator('[data-testid="studio-preview-frame"]')
    await frame.locator('body').waitFor({ state: 'visible', timeout: 20_000 })
    let seen = ''
    for (let i = 0; i < 40; i++) {
      seen = await frame.locator('body').innerText().catch(() => '')
      if (seen.includes(SENTENCE)) break
      await wait(200)
    }
    if (!seen.includes(SENTENCE)) throw new Error('the preview iframe does not show the draft sentence')
    log('preview iframe shows the draft sentence (chars', seen.length + ')')
    await wait(2000)
    await shot('walkthrough-04-preview-open-ar.png')

    /* 7 ── «إغلاق المعاينة» */
    log('closing the preview')
    await page.getByTestId('studio-preview-close').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="studio-preview-frame"]'), null, {
      timeout: 15_000,
    })
    await wait(700)
    if (!(await editor.innerText()).includes(SENTENCE)) throw new Error('the draft was lost when the preview closed')

    /* 8 ── «نشر المتن» → confirm «نشر» */
    const before = fs.statSync(path.join(site.root, 'products', 'index.html'))
    const beforeSha = sha256(fs.readFileSync(path.join(site.root, 'products', 'index.html')))
    log('publishing · file before:', before.size, 'bytes', beforeSha.slice(0, 12) + '…')
    await page.getByTestId('studio-publish').click()
    await page.getByTestId('studio-publish-dialog').waitFor({ state: 'visible', timeout: 20_000 })
    await wait(900)
    await page.getByTestId('studio-publish-confirm').click()
    // The result panel renders twice: inside the dialog and in the studio's own status strip.
    // Capture the dialog's copy, which is the one the screenshot is about.
    const publishResult = page.getByTestId('studio-publish-dialog').getByTestId('studio-publish-result')
    await publishResult.waitFor({ state: 'visible', timeout: 45_000 })
    await wait(400)
    publishText = (await publishResult.innerText()).replace(/\s*\n\s*/g, ' · ')
    log('publish result:', publishText)
    const written = await publishResult.getAttribute('data-written')
    if (written !== 'true') throw new Error('publish did not report written=true: ' + publishText)
    await wait(1300)
    await shot('walkthrough-05-publish-result-ar.png')

    /* 9 ── the published page, from the provisioned site */
    const file = path.join(site.root, 'products', 'index.html')
    const after = fs.statSync(file)
    const html = fs.readFileSync(file, 'utf8')
    const onDisk = html.includes(SENTENCE)
    log('file after:', after.size, 'bytes', sha256(html).slice(0, 12) + '…', '· sentence on disk:', onDisk)
    if (!onDisk) throw new Error('the published file on disk does not contain the sentence')

    const publishedUrl = staticSite.url + '/products/'
    log('opening the published page', publishedUrl)
    await page.goto(publishedUrl, { waitUntil: 'load' })
    await wait(700)
    const bodyText = await page.locator('body').innerText()
    publishedShowsSentence = bodyText.includes(SENTENCE)
    if (!publishedShowsSentence) throw new Error('the served published page does not contain the sentence')
    const h1 = (await page.locator('h1').first().innerText()).trim()
    log('published page shows the sentence · h1:', JSON.stringify(h1))
    await page
      .locator('p')
      .filter({ hasText: SENTENCE })
      .first()
      .scrollIntoViewIfNeeded()
      .catch(() => {})
    await wait(1600)
    await shot('walkthrough-06-published-page.png')
    await wait(1200)

    result = {
      sentence: SENTENCE,
      publishResult: publishText,
      publishedUrl,
      publishedPageTitleInFile: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || null,
      h1,
      fileBytes: { before: before.size, after: after.size },
      fileSha256: { before: beforeSha, after: sha256(html) },
      publishedShowsSentence,
      pageErrors: pageErrors.filter((e) => !/favicon|404 \(Not Found\)/.test(e)).slice(0, 10),
    }
  } finally {
    const video = page.video()
    await context.close()
    await browser.close()
    try {
      const raw = await video.path()
      videoPath = path.join(OUT, `walkthrough-${shorten}.webm`)
      fs.copyFileSync(raw, videoPath)
      log('video written', videoPath, fs.statSync(videoPath).size, 'bytes')
    } catch (e) {
      console.error('[walkthrough] could not save video:', e.message)
    }
    try {
      fs.rmSync(videoTmp, { recursive: true, force: true })
    } catch { /* ignore */ }
    try {
      await new Promise((r) => staticSite.server.close(r))
    } catch { /* ignore */ }
    await teardown().catch(() => {})
  }

  /* 10 ── small poster png from the studio-with-draft frame */
  const draftShot = path.join(OUT, 'walkthrough-03-studio-draft-ar.png')
  posterPath = path.join(OUT, `walkthrough-${shorten}-poster.png`)
  if (fs.existsSync(FFMPEG) && fs.existsSync(draftShot)) {
    try {
      execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', draftShot, '-vf', 'scale=640:400:flags=lanczos', '-frames:v', '1', posterPath])
      console.log('[walkthrough] poster', posterPath, fs.statSync(posterPath).size, 'bytes')
    } catch (e) {
      console.error('[walkthrough] ffmpeg poster failed:', e.message)
      posterPath = null
    }
  } else {
    console.log('[walkthrough] ffmpeg not available — poster not produced')
    posterPath = null
  }

  /* 11 ── ffprobe, so the .webm is verified rather than assumed */
  let probe = null
  if (fs.existsSync(FFPROBE) && videoPath && fs.existsSync(videoPath)) {
    try {
      const out = execFileSync(
        FFPROBE,
        ['-v', 'error', '-show_entries', 'format=duration,size,format_name:stream=codec_name,width,height', '-of', 'json', videoPath],
        { encoding: 'utf8' },
      )
      probe = JSON.parse(out)
    } catch (e) {
      probe = { error: e.message }
    }
  }

  const summary = {
    recordedAt: new Date().toISOString(),
    readme: 'disposable instance provisioned by tests/acceptance/lib/provision.mjs (own data/ports)',
    baseURL: state.baseURL,
    provisionedData: state.dataDir,
    siteRoot: site.root,
    sha: shorten,
    video: videoPath ? { path: videoPath, bytes: fs.statSync(videoPath).size, probe } : null,
    poster: posterPath ? { path: posterPath, bytes: fs.statSync(posterPath).size } : null,
    screenshots: shots,
    ...result,
    elapsedSeconds: Number(((Date.now() - started) / 1000).toFixed(1)),
  }
  fs.writeFileSync(path.join(OUT, `walkthrough-${shorten}.json`), JSON.stringify(summary, null, 2) + '\n')
  console.log('[walkthrough] SUMMARY ' + JSON.stringify(summary))
}

main().catch(async (e) => {
  console.error('[walkthrough] FAILED:', e && e.stack ? e.stack : e)
  await teardown().catch(() => {})
  process.exitCode = 1
})
