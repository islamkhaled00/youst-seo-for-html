/**
 * UI-F3 acceptance environment — provisioning.
 *
 * Creates a DISPOSABLE organization, websites, users and a disposable copy of the demo
 * sites, all outside the repository and outside the owner's demo directories:
 *
 *   E:/tmp/uif3-data      the product's YOUST_DATA (identity + seo store)
 *   E:/tmp/uif3-site-a    copy of E:/youst-demo/site      (website 1, Arabic + English)
 *   E:/tmp/uif3-site-b    copy of E:/youst-demo/site-2    (website 2, same organization)
 *   E:/tmp/uif3-site-x    copy of E:/youst-demo/site      (another organization — tenant isolation)
 *   E:/tmp/uif3-site-w    copy of E:/youst-demo/site      (single-site plugin server — HTML write proof)
 *
 * Nothing here writes to E:/youst-demo or E:/youst-demo-ux: the demo folders are only read.
 * Every account this script creates is local to the disposable data dir and its password is
 * generated for this suite — the owner's password is never read, typed or stored.
 *
 * Everything is done through the product's own surfaces:
 *   POST /api/v1/auth/setup     first-run claim (localhost, no session yet)
 *   POST /api/v1/auth/login     the session cookie the suite reuses
 *   POST /api/v1/organizations  second tenant
 *   POST /api/v1/websites       second website / foreign website
 *   POST /api/v1/users          scoped roles (viewer, other-tenant admin)
 *   youst import / youst analyze  the documented CLI: page records + scores from the real HTML
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeGalleryImages } from './fixture-images.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(HERE, '../../../..')

export const DATA = path.resolve(process.env.UIF3_DATA || 'E:/tmp/uif3-data')
export const PORT = Number(process.env.UIF3_PORT || 4491)
export const PLUGIN_PORT = Number(process.env.UIF3_PLUGIN_PORT || 4492)
export const SITE_A = path.resolve(process.env.UIF3_SITE || 'E:/tmp/uif3-site-a')
export const SITE_B = path.resolve(process.env.UIF3_SITE_2 || 'E:/tmp/uif3-site-b')
export const SITE_F = path.resolve(process.env.UIF3_SITE_F || 'E:/tmp/uif3-site-x')
export const SITE_W = path.resolve(process.env.UIF3_SITE_W || 'E:/tmp/uif3-site-w')
export const SITE_EMPTY = path.resolve(process.env.UIF3_SITE_EMPTY || 'E:/tmp/uif3-site-empty')
export const DEMO = path.resolve(process.env.UIF3_DEMO || 'E:/youst-demo')
export const STATE_FILE = path.join(DATA, 'acceptance-state.json')
export const AUTH_DIR = path.join(DATA, 'auth')

const OWNER = { email: 'owner@uif3.local', password: 'Accep7ance!Suite#uif3', name: 'UI-F3 Owner' }
const VIEWER = { email: 'viewer@uif3.local', password: 'Insp3ctor!Suite#uif3', name: 'UI-F3 Read Only' }
const OUTSIDER = { email: 'outsider@uif3.local', password: 'Oth3r!Suite#uif3-accept', name: 'UI-F3 Other Tenant' }

/* ------------------------------------------------------------------ http */

// The rebrand issues `rm_sid`; a legacy `yse_sid` is still accepted but revoked on rotation.
// The name is captured from the login response instead of assumed, so a rename cannot silently
// turn every authenticated call into a 401 again.
let SESSION_COOKIE = process.env.UIF3_COOKIE_NAME || 'rm_sid'
const sidName = () => SESSION_COOKIE


const base = () => `http://127.0.0.1:${PORT}`

async function call(method, urlPath, { body, sid, csrf, baseUrl } = {}) {
  const headers = { accept: 'application/json' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  // cookie renamed in the RankMadar rebrand (rm_sid); send the name the session was issued under
  if (sid) headers.cookie = `${sidName()}=` + sid
  if (csrf) headers['x-csrf-token'] = csrf
  const res = await fetch((baseUrl || base()) + urlPath, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = { raw: text } }
  if (res.status >= 400) {
    const err = new Error(`${method} ${urlPath} → ${res.status} ${JSON.stringify(json)}`)
    err.status = res.status
    throw err
  }
  return { status: res.status, json, headers: res.headers }
}

async function waitFor(url, timeoutMs = 30_000) {
  const started = Date.now()
  let last = ''
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.status < 500) return
      last = 'HTTP ' + res.status
    } catch (e) {
      last = e.message
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`server did not answer at ${url} within ${timeoutMs}ms (${last})`)
}

/* ------------------------------------------------------------------ processes */

function startNode(args, env, logFile) {
  const out = fs.openSync(logFile, 'a')
  const child = spawn(process.execPath, args, {
    cwd: REPO,
    env: { ...process.env, ...env },
    stdio: ['ignore', out, out],
    windowsHide: true,
    // The provisioning process exits before Playwright runs a single test: the server must be
    // its own process group, or closing this console takes it down with us.
    detached: true,
  })
  child.unref()
  return child
}

function pidFile(name) {
  return path.join(DATA, name + '.pid')
}

async function stop(child, name) {
  if (!child || child.exitCode !== null) return
  try { child.kill('SIGTERM') } catch { /* already gone */ }
  for (let i = 0; i < 40 && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100))
  if (child.exitCode === null) { try { child.kill('SIGKILL') } catch { /* ignore */ } }
  try { fs.unlinkSync(pidFile(name)) } catch { /* not created */ }
}

/**
 * Make sure nothing else is listening on a port this run owns.
 *
 * A previous run's server (or a manual probe) holding 4491 would answer `/healthz` with its own
 * in-memory identity, and this run's bootstrap would be refused with ALREADY_BOOTSTRAPPED. Killing
 * by port is the only reliable way to reclaim it: the pid file lives in the data dir we just wiped.
 */
function freePort(port) {
  const listener = () => {
    try {
      if (process.platform === 'win32') {
        const out = execSync('netstat -ano', { encoding: 'utf8', windowsHide: true })
        const pids = out
          .split(/\r?\n/)
          .filter((line) => line.includes(':' + port + ' ') && /LISTENING/i.test(line))
          .map((line) => line.trim().split(/\s+/).pop())
          .filter((pid) => pid && pid !== '0')
        return [...new Set(pids)]
      }
      const out = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, { encoding: 'utf8' })
      return out.split(/\s+/).filter(Boolean)
    } catch {
      return []
    }
  }
  for (const pid of listener()) {
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore', windowsHide: true })
      else process.kill(Number(pid), 'SIGKILL')
      console.log('[uif3] reclaimed port', port, 'from pid', pid)
    } catch { /* already gone */ }
  }
}

/* ------------------------------------------------------------------ site copies */

function copySite(from, to, { marker } = {}) {
  fs.rmSync(to, { recursive: true, force: true })
  fs.cpSync(from, to, { recursive: true })
  // the demo folder ships its own plugin data next to the pages; a disposable copy does not need it
  fs.rmSync(path.join(to, 'rankmadar-data'), { recursive: true, force: true })
  if (marker) {
    // a page only this tenant has: if a foreign session ever returns it, isolation is broken
    const dir = path.join(to, marker.slug)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'index.html'), `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<title>${marker.title}</title>
<meta name="description" content="${marker.description}">
<link rel="canonical" href="https://${marker.host}/${marker.slug}/">
</head>
<body>
<article>
  <h1>${marker.title}</h1>
  <p>${marker.body}</p>
</article>
</body>
</html>
`, 'utf8')
  }
}

/**
 * Adds a page that has real content and headings but NO h1 — the negative case for the H1
 * assessment. Derived from the copied /about/ page by removing its <h1>; no other change.
 */
function addNoHeadingPage(siteDir) {
  const source = path.join(siteDir, 'about', 'index.html')
  let html = fs.readFileSync(source, 'utf8')
  html = html.replace(/<title>[^<]*<\/title>/, '<title>الضمان والجودة | مصنع النيل للبلاستيك</title>')
  html = html.replace(
    /<meta name="description" content="[^"]*">/,
    '<meta name="description" content="كيف يضمن مصنع النيل للبلاستيك جودة كل دفعة إنتاج، من قياس الأبعاد إلى اختبار الضغط وتسليم الشهادات مع كل شحنة.">',
  )
  html = html.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="https://nileplast.example/no-heading/">')
  html = html.replace(/\s*<h1>[^<]*<\/h1>\n?/, '\n')
  if (/<h1\b/i.test(html)) throw new Error('the no-heading fixture still contains an <h1>')
  // The image studio's fixture lives on this page, not on the demo's own pages. Three files:
  //   plant-line.png — the file `/products/` also declares, so the server's shared-reference
  //                    refusal (`ESHARED`) has a subject two pages really share;
  //   certified.png  — no alt text, the case the `alt=missing` filter has to find;
  //   packaging.png  — unique to this page and described, so the missing filter narrows the list.
  // They are written here because `E:/youst-demo/site/products/index.html` is itself a publish
  // target of the Content Studio: a run that publishes into the demo replaces that body, and the
  // images inside it with it (measured 2026-12-18: the page went from three images to one, which
  // left the site declaring two and no file shared by two pages). The copy is disposable; the
  // demo is not ours to repair.
  const productsHtml = fs.readFileSync(path.join(siteDir, 'products', 'index.html'), 'utf8')
  if (!productsHtml.includes('/assets/gallery/plant-line.png')) {
    throw new Error(
      'the demo products page no longer references /assets/gallery/plant-line.png — the image studio ' +
        'fixture needs one file that two pages share, so this must fail here rather than in a spec',
    )
  }
  const gallery = [
    '<figure><img src="/assets/gallery/plant-line.png" alt="Injection moulding line at the Nile Plastics plant" width="600"><figcaption>The moulding line.</figcaption></figure>',
    '<img src="/assets/gallery/certified.png" width="96" height="96">',
    '<img src="/assets/gallery/packaging.png" alt="Cartons stacked and wrapped for dispatch" width="600">',
    // A file the site declares and the disk does not have: the image studio must show a labelled
    // placeholder for it, never a stand-in picture (and never the product's own logo).
    '<img src="/assets/gallery/missing-shot.png" alt="A photograph that was never uploaded" width="600">',
  ].join('\n')
  html = /<\/article>/i.test(html)
    ? html.replace(/<\/article>/i, gallery + '\n</article>')
    : html.replace(/<\/main>/i, gallery + '\n</main>')
  const dir = path.join(siteDir, 'no-heading')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8')
}

/**
 * A page nobody has analysed, which also tells crawlers not to index it.
 *
 * Written AFTER the bulk-analysis step on purpose: it is imported, but never scored, so the audit
 * has a row where the two axes genuinely differ from every other page — content analysis
 * `unanalysed` and indexing directive `noindex` at once. The old single-class model could only say
 * one of those, which is exactly the bug this fixture exists to catch.
 */
function addNeverAnalysedPage(siteDir) {
  const title = 'سياسة الإرجاع غير المنشورة | مصنع النيل للبلاستيك'
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="description" content="مسودة سياسة إرجاع لم تُعتمد بعد، تحمل توجيه noindex حتى لا تُفهرس قبل النشر.">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="https://nileplast.example/never-analysed/">
</head>
<body>
<article>
  <h1>سياسة الإرجاع</h1>
  <p>تُقبل إعادة المنتجات خلال أربعة عشر يوماً من الاستلام، بشرط أن تكون العبوة سليمة وأن يُرفق إثبات الشراء. تُراجع كل حالة خلال يومي عمل، ويُعاد المبلغ إلى وسيلة الدفع نفسها.</p>
  <p>البضائع المصنوعة حسب الطلب لا تُقبل إعادتها إلا إذا وصلت معيبة، ويُتحقق من ذلك في مصنع النيل للبلاستيك قبل أي استبدال.</p>
  <h2>كيف تُطلب الإعادة</h2>
  <p>يُرسل رقم الطلب وصورة العبوة إلى خدمة العملاء، ثم يُصدر فريق المخازن إذن الإرجاع ويُبلّغ به العميل خلال يوم عمل واحد.</p>
</article>
</body>
</html>
`
  const dir = path.join(siteDir, 'never-analysed')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8')
  return { url: '/never-analysed/', title }
}

/* ------------------------------------------------------------------ page import (the CLI's own dump) */

async function buildDump(siteDir, websiteId, siteName, baseUrl, keyphraseFor) {
  const core = await import(pathToFileURL(path.join(REPO, 'packages/rankmadar-core/src/index.mjs')).href)
  const store = await import(pathToFileURL(path.join(REPO, 'packages/rankmadar-store/src/index.mjs')).href)
  const root = path.resolve(siteDir)

  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== 'rankmadar-data') walk(path.join(dir, e.name), out); continue }
      if (/^index\.html?$/i.test(e.name)) out.push(path.join(dir, e.name))
    }
    return out.sort()
  }
  const urlOf = (file) => '/' + path.relative(root, file).split(path.sep).join('/').replace(/(^|\/)index\.html?$/i, '$1')
  const pick = (html, re) => { const m = html.match(re); return m ? m[1].trim().replace(/\s+/g, ' ') : '' }

  /**
   * The editor's documented heading notation: a line starting with `#`/`##` is the structure the
   * author sees in the textarea ("Lines starting with # or ## are sent to the structure checks").
   * The outline itself is read from the page's real <hN> tags by the product's own headingOutline,
   * so the H1 the analysis sees is the H1 that is in the file.
   */
  const withOutline = (text, headings) => {
    const lines = String(text || '').split('\n')
    const used = new Set()
    for (const h of headings) {
      const want = h.text.trim()
      const idx = lines.findIndex((line, i) => !used.has(i) && line.trim() === want)
      if (idx >= 0) { lines[idx] = '#'.repeat(h.level) + ' ' + want; used.add(idx) }
    }
    return lines.join('\n')
  }

  const pages = {}
  const summary = []
  for (const file of walk(root)) {
    const html = fs.readFileSync(file, 'utf8')
    const url = urlOf(file)
    const article = (html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) || [])[1] || html
    const headings = core.headingOutline(html)
    const text = core.htmlToText(article).replace(/\s+\n/g, '\n').trim()
    const id = store.pageIdFor(websiteId, url)
    const lang = pick(html, /<html[^>]*\blang=["']([a-z-]+)["']/i)
    pages[id] = {
      ...store.emptyRecord(),
      id,
      websiteId,
      contentType: 'page',
      sourceId: url,
      url,
      slug: url.replace(/^\//, '').replace(/\/$/, '') || 'home',
      locale: lang || null,
      title: pick(html, /<title[^>]*>([\s\S]*?)<\/title>/i) || null,
      description: pick(html, /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)/i) || null,
      canonical: pick(html, /<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)/i) || null,
      // The record's robots directive, read from the page's own <head>. Without this a page that
      // says `noindex` in its markup was stored as "no directive", and the audit could not report
      // an indexing directive it was never given.
      robots: pick(html, /<meta[^>]*name=["']robots["'][^>]*content=["']([^"']*)/i) || null,
      keyphrase: keyphraseFor(url) || '',
      keyphrases: [],
      content: withOutline(text, headings),
      headings,
      contentHash: store.hashContent(html),
      analysis: null,
      version: 1,
      status: 'published',
      origin: 'import',
      createdAt: new Date().toISOString(),
      modifiedAt: new Date().toISOString(),
    }
    summary.push({ url, id, locale: lang, headings: headings.length })
  }
  // No `site` block: `importAll` merges it into the store-wide record, which would rename every
  // website to the last imported one. The website's own identity row stays the source of its name.
  return { dump: { schemaVersion: 1, exportedAt: new Date().toISOString(), pages, revisions: [] }, summary }
}

async function runCli(args, label) {
  const out = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(REPO, 'packages/rankmadar-cli/bin/rankmadar.mjs'), ...args], {
      cwd: REPO, windowsHide: true,
    })
    let buf = ''
    child.stdout.on('data', (d) => { buf += d })
    child.stderr.on('data', (d) => { buf += d })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, buf }))
  })
  if (out.code !== 0) throw new Error(`${label} failed (${out.code}):\n${out.buf}`)
  return out.buf
}

/* ------------------------------------------------------------------ cookies */

function cookieObject(setCookie) {
  const [pair, ...attrs] = String(setCookie).split(';').map((s) => s.trim())
  const eq = pair.indexOf('=')
  const cookie = {
    name: pair.slice(0, eq),
    value: pair.slice(eq + 1),
    domain: '127.0.0.1',
    path: '/',
    expires: -1,
    httpOnly: false,
    secure: false,
    sameSite: 'Lax',
  }
  for (const attr of attrs) {
    const [k, v] = attr.split('=').map((s) => (s || '').trim())
    const key = k.toLowerCase()
    if (key === 'path') cookie.path = v
    if (key === 'httponly') cookie.httpOnly = true
    if (key === 'secure') cookie.secure = true
    if (key === 'samesite') cookie.sameSite = v
    if (key === 'max-age') cookie.expires = Math.floor(Date.now() / 1000) + Number(v)
  }
  return cookie
}

/** Sign in through the product's own endpoint and keep only what the browser would keep. */
async function login(email, password) {
  const res = await fetch(base() + '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const json = await res.json()
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(json)}`)
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')]
  // The cookie was renamed to `rm_sid` in the RankMadar rebrand; the legacy name is still accepted
  // for compatibility (and revoked on rotation), so the harness reads whichever the server sets.
  const raw = (setCookie || []).find((c) => c && (c.startsWith('rm_sid=') || c.startsWith('yse_sid=')))
  if (!raw) throw new Error('login did not set the session cookie')
  SESSION_COOKIE = raw.split('=')[0]
  const cookie = cookieObject(raw)
  return { cookie, csrf: json.csrf, user: json.user }
}

/* ------------------------------------------------------------------ provision */

export async function provision({ verbose = true } = {}) {
  const log = (...a) => { if (verbose) console.log('[uif3]', ...a) }
  const demoA = path.join(DEMO, 'site')
  const demoB = path.join(DEMO, 'site-2')
  for (const dir of [demoA, demoB]) {
    if (!fs.existsSync(path.join(dir, 'index.html'))) throw new Error('demo site not found: ' + dir)
  }

  freePort(PORT)
  freePort(PLUGIN_PORT)

  log('disposable data dir', DATA)
  fs.rmSync(DATA, { recursive: true, force: true })
  fs.mkdirSync(DATA, { recursive: true })
  fs.mkdirSync(AUTH_DIR, { recursive: true })

  log('disposable copies of the demo sites')
  copySite(demoA, SITE_A)
  // The suite draws its own gallery pictures instead of trusting the demo's files: the demo once
  // carried byte-identical copies of the product artwork under these names, and the image studio
  // (correctly) showed them. Owning the pixels here means a card that shows the brand logo is a
  // failure of the dashboard, not an accident of the demo.
  const gallery = writeGalleryImages(path.join(SITE_A, 'assets', 'gallery'), { backup: false })
  log('gallery fixture', gallery.map((g) => g.name + ' ' + g.width + '×' + g.height + ' ' + g.bytes + 'B').join(' · '))
  addNoHeadingPage(SITE_A)
  copySite(demoB, SITE_B)
  copySite(demoA, SITE_F, {
    marker: {
      slug: 'foreign-only',
      title: 'Foreign tenant page',
      description: 'A page that belongs to another organization. It must never appear in the first tenant.',
      body: 'This record exists only to prove that a second organization cannot read the first.',
      host: 'foreign.example',
    },
  })
  copySite(demoA, SITE_W)
  // a website with nothing in it: the honest empty state has to come from the product, not a stub
  fs.rmSync(SITE_EMPTY, { recursive: true, force: true })
  fs.mkdirSync(SITE_EMPTY, { recursive: true })

  // 1) boot a server on the empty data dir so the product itself can bootstrap the tenant
  let server = startNode(['server/m2.mjs'], {
    YOUST_PORT: String(PORT), YOUST_HOST: '127.0.0.1', YOUST_DATA: DATA,
    YOUST_STORAGE: 'json', YOUST_IDENTITY: 'json', NODE_ENV: 'test',
  }, path.join(DATA, 'server.log'))
  fs.writeFileSync(pidFile('server'), String(server.pid))
  await waitFor(base() + '/healthz')
  log('server up on', base())

  const setup = await call('POST', '/api/v1/auth/setup', {
    body: {
      email: OWNER.email, password: OWNER.password, name: OWNER.name,
      orgName: 'UI-F3 Acceptance Org (disposable)',
      website: { name: 'Nile Plastics (acceptance copy)', baseUrl: 'https://nileplast.example', root: SITE_A },
    },
  })
  const orgA = setup.json.org
  const siteA = setup.json.website
  log('bootstrapped org', orgA.id, '· website', siteA.id)

  const owner = await login(OWNER.email, OWNER.password)

  const siteB = (await call('POST', '/api/v1/websites', {
    sid: owner.cookie.value, csrf: owner.csrf,
    body: { orgId: orgA.id, name: 'Delta Packaging (acceptance copy)', baseUrl: 'https://deltapack.example', root: SITE_B },
  })).json.website
  log('second website in the same organization', siteB.id)

  const siteEmpty = (await call('POST', '/api/v1/websites', {
    sid: owner.cookie.value, csrf: owner.csrf,
    body: { orgId: orgA.id, name: 'Empty Site (acceptance)', baseUrl: 'https://empty.example', root: SITE_EMPTY },
  })).json.website
  log('empty website (no pages, never scanned)', siteEmpty.id)

  const orgB = (await call('POST', '/api/v1/organizations', {
    sid: owner.cookie.value, csrf: owner.csrf, body: { name: 'Foreign Tenant (disposable)' },
  })).json.org
  const siteF = (await call('POST', '/api/v1/websites', {
    sid: owner.cookie.value, csrf: owner.csrf,
    body: { orgId: orgB.id, name: 'Foreign Tenant Site', baseUrl: 'https://foreign.example', root: SITE_F },
  })).json.website
  log('other organization', orgB.id, '· website', siteF.id)

  await call('POST', '/api/v1/users', {
    sid: owner.cookie.value, csrf: owner.csrf,
    body: { email: VIEWER.email, password: VIEWER.password, name: VIEWER.name, orgId: orgA.id, websiteId: siteA.id, role: 'viewer' },
  })
  await call('POST', '/api/v1/users', {
    sid: owner.cookie.value, csrf: owner.csrf,
    body: { email: OUTSIDER.email, password: OUTSIDER.password, name: OUTSIDER.name, orgId: orgB.id, websiteId: siteF.id, role: 'website_admin' },
  })
  log('scoped users created: viewer (read-only, website 1) · outsider (website_admin, other org)')

  await stop(server, 'server')

  // 2) seed the store while the server is stopped: the CLI is the product's documented import path
  log('importing the copied HTML pages through `youst import`')
  const keyphrases = {
    [SITE_A]: (url) => (url === '/' ? 'مصنع بلاستيك في مصر' : url === '/about/' ? 'مصنع النيل للبلاستيك' : ''),
    [SITE_B]: (url) => (url === '/' ? 'packaging supplier' : ''),
    [SITE_F]: () => '',
  }
  const targets = [
    { site: SITE_A, wid: siteA.id, name: 'Nile Plastics (acceptance copy)', base: 'https://nileplast.example', label: 'website 1' },
    { site: SITE_B, wid: siteB.id, name: 'Delta Packaging (acceptance copy)', base: 'https://deltapack.example', label: 'website 2' },
    { site: SITE_F, wid: siteF.id, name: 'Foreign Tenant Site', base: 'https://foreign.example', label: 'other tenant' },
  ]
  const pages = {}
  for (const t of targets) {
    const { dump, summary } = await buildDump(t.site, t.wid, t.name, t.base, keyphrases[t.site])
    const file = path.join(DATA, 'import-' + t.wid + '.json')
    fs.writeFileSync(file, JSON.stringify(dump, null, 2))
    const imported = await runCli([
      'import', '--file', file, '--store', path.join(DATA, 'seo'),
      '--identity', path.join(DATA, 'identity', 'rankmadar-identity.json'), '--website', t.wid,
    ], 'youst import (' + t.label + ')')
    log(t.label, imported.trim().split('\n').pop(), '·', summary.length, 'pages')
    pages[t.wid] = summary
  }

  // 3) restart the server so it serves the seeded store
  server = startNode(['server/m2.mjs'], {
    YOUST_PORT: String(PORT), YOUST_HOST: '127.0.0.1', YOUST_DATA: DATA,
    YOUST_STORAGE: 'json', YOUST_IDENTITY: 'json', NODE_ENV: 'test',
  }, path.join(DATA, 'server.log'))
  fs.writeFileSync(pidFile('server'), String(server.pid))
  await waitFor(base() + '/healthz')

  // 4) score the imported records through the dashboard's own analysis endpoint: the bulk run is
  //    website-scoped by construction (`runBulkAnalysis` refuses a record that is not this site's),
  //    which the CLI's folder walk is not when three copies share the same URLs.
  log('scoring every website through POST /api/admin/sites/:id/bulk-analysis')
  for (const t of targets) {
    const res = await call('POST', '/api/admin/sites/' + encodeURIComponent(t.wid) + '/bulk-analysis', {
      sid: owner.cookie.value, csrf: owner.csrf, body: { maxPages: 50, concurrency: 2 },
    })
    const out = res.json
    log(t.label, 'analysed', (out.analysed || []).length, '· skipped', (out.skipped || []).length, '· errors', (out.errors || []).length)
    if ((out.errors || []).length) throw new Error('bulk analysis failed for ' + t.label + ': ' + JSON.stringify(out.errors))
  }
  const inventory = await call('GET', '/api/admin/sites?limit=100', { sid: owner.cookie.value })
  for (const row of inventory.json.rows) {
    if (row.id === siteEmpty.id) {
      if (row.pages.total !== 0) throw new Error('the empty website is not empty: ' + JSON.stringify(row.pages))
      continue
    }
    if (row.pages.analysed !== row.pages.total) {
      throw new Error(`seeded scores are incomplete for ${row.name}: ${row.pages.analysed}/${row.pages.total} pages analysed`)
    }
  }
  log('every seeded website is fully analysed:',
    inventory.json.rows.map((r) => `${r.name} ${r.pages.analysed}/${r.pages.total}`).join(' · '))

  // 4b) one page that nobody analysed and that carries `noindex` — the audit must report both.
  //     Written and imported after the bulk run, so its record really has `analysis: null`; the
  //     import payload is filtered to this page alone, because `importAll` overwrites every record
  //     it is given and would otherwise blank the analyses seeded above.
  const neverAnalysedFile = addNeverAnalysedPage(SITE_A)
  const fresh = await buildDump(SITE_A, siteA.id, 'Nile Plastics (acceptance copy)', 'https://nileplast.example', keyphrases[SITE_A])
  const onlyNew = Object.fromEntries(
    Object.entries(fresh.dump.pages).filter(([, page]) => page.url === neverAnalysedFile.url),
  )
  if (Object.keys(onlyNew).length !== 1) {
    throw new Error('the never-analysed fixture was not found in the dump: ' + neverAnalysedFile.url)
  }
  const fixtureDump = path.join(DATA, 'import-never-analysed.json')
  fs.writeFileSync(fixtureDump, JSON.stringify({ ...fresh.dump, pages: onlyNew }, null, 2))
  // The running server holds the JSON store in memory (which is why step 2 seeds while it is
  // stopped), so the import has to happen with the server down and a fresh one has to come up.
  await stop(server, 'server')
  await runCli([
    'import', '--file', fixtureDump, '--store', path.join(DATA, 'seo'),
    '--identity', path.join(DATA, 'identity', 'rankmadar-identity.json'), '--website', siteA.id,
  ], 'youst import (never-analysed fixture)')
  server = startNode(['server/m2.mjs'], {
    YOUST_PORT: String(PORT), YOUST_HOST: '127.0.0.1', YOUST_DATA: DATA,
    YOUST_STORAGE: 'json', YOUST_IDENTITY: 'json', NODE_ENV: 'test',
  }, path.join(DATA, 'server.log'))
  fs.writeFileSync(pidFile('server'), String(server.pid))
  await waitFor(base() + '/healthz')
  const afterFixture = await call('GET', '/api/v1/websites/' + encodeURIComponent(siteA.id) + '/technical?limit=500', {
    sid: owner.cookie.value,
  })
  const fixtureRow = (afterFixture.json.rows || []).find((row) => row.url === neverAnalysedFile.url)
  if (!fixtureRow) throw new Error('the never-analysed fixture is not in the technical rows')
  if (fixtureRow.analysis !== null) throw new Error('the never-analysed fixture already carries an analysis')
  if (fixtureRow.robots.noindex !== true) {
    throw new Error('the never-analysed fixture is not noindex: ' + JSON.stringify(fixtureRow.robots))
  }
  const neverAnalysed = { url: neverAnalysedFile.url, id: fixtureRow.id, title: neverAnalysedFile.title }
  log(
    'never-analysed fixture:',
    neverAnalysed.url,
    '· id',
    neverAnalysed.id,
    '· analysis',
    String(fixtureRow.analysis),
    '· robots',
    fixtureRow.robots.value,
  )

  // 5) the single-site plugin server on its own copy: the surface that writes HTML to disk
  const plugin = startNode(['server/serve.mjs', '--site', SITE_W, '--port', String(PLUGIN_PORT)], {}, path.join(DATA, 'plugin.log'))
  fs.writeFileSync(pidFile('plugin'), String(plugin.pid))
  await waitFor(`http://127.0.0.1:${PLUGIN_PORT}/__youst/admin.js`)
  log('plugin server up on', `http://127.0.0.1:${PLUGIN_PORT}`)

  // 6) authenticated states, written the way a browser would hold them
  const viewer = await login(VIEWER.email, VIEWER.password)
  const outsider = await login(OUTSIDER.email, OUTSIDER.password)
  const ownerAgain = await login(OWNER.email, OWNER.password)

  const saveState = (name, session) => {
    fs.writeFileSync(path.join(AUTH_DIR, name + '.json'), JSON.stringify({ cookies: [session.cookie], origins: [] }, null, 2))
    return path.join(AUTH_DIR, name + '.json')
  }
  const states = {
    owner: saveState('owner', ownerAgain),
    viewer: saveState('viewer', viewer),
    outsider: saveState('outsider', outsider),
  }

  const pageA = pages[siteA.id]
  // pages[] was summarised before the never-analysed fixture was written; the state list must
  // match what the server now serves, or specs that compare a.pages.length fail by one.
  if (pageA && !pageA.some((p) => p.url === neverAnalysed.url)) {
    pageA.push({ url: neverAnalysed.url, id: neverAnalysed.id, locale: 'ar', headings: 2 })
  }
  const byUrl = (wid, url) => (pages[wid] || []).find((p) => p.url === url)
  const state = {
    createdAt: new Date().toISOString(),
    baseURL: base(),
    pluginURL: `http://127.0.0.1:${PLUGIN_PORT}`,
    dataDir: DATA,
    sites: {
      a: { id: siteA.id, name: siteA.name, root: SITE_A, pages: pageA },
      b: { id: siteB.id, name: siteB.name, root: SITE_B, pages: pages[siteB.id] },
      foreign: { id: siteF.id, name: siteF.name, root: SITE_F, pages: pages[siteF.id] },
      empty: { id: siteEmpty.id, name: siteEmpty.name, root: SITE_EMPTY, pages: [] },
      write: { root: SITE_W },
    },
    orgs: { a: orgA.id, foreign: orgB.id },
    users: {
      owner: { email: OWNER.email, password: OWNER.password, csrf: ownerAgain.csrf },
      viewer: { email: VIEWER.email, password: VIEWER.password, csrf: viewer.csrf },
      outsider: { email: OUTSIDER.email, password: OUTSIDER.password, csrf: outsider.csrf },
    },
    pages: {
      h1: byUrl(siteA.id, '/about/'),
      noH1: byUrl(siteA.id, '/no-heading/'),
      home: byUrl(siteA.id, '/'),
      products: byUrl(siteA.id, '/products/'),
      neverAnalysed,
      foreign: byUrl(siteF.id, '/foreign-only/') || (pages[siteF.id] || [])[0],
    },
    states,
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
  log('state written to', STATE_FILE)
  return state
}

export async function teardown() {
  for (const name of ['server', 'plugin']) {
    const file = pidFile(name)
    if (!fs.existsSync(file)) continue
    const pid = Number(fs.readFileSync(file, 'utf8'))
    try { process.kill(pid, 'SIGTERM') } catch { /* already gone */ }
    await new Promise((r) => setTimeout(r, 300))
    try { process.kill(pid, 0); process.kill(pid, 'SIGKILL') } catch { /* gone */ }
    fs.rmSync(file, { force: true })
  }
}

export function readState() {
  if (!fs.existsSync(STATE_FILE)) throw new Error('acceptance state missing — run the global setup (npx playwright test)')
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const mode = process.argv[2] || 'up'
  if (mode === 'down') {
    await teardown()
    console.log('[uif3] servers stopped')
  } else {
    await provision()
    console.log('[uif3] ready')
  }
}
