/**
 * API evidence for the technical sections (session UI-1).
 *
 * Signs in through the product's own endpoint in Node, keeps the `yse_sid` cookie in memory and
 * injects it on every request — no password is typed into a form and no credential is written to
 * disk or printed. The credential file is read from the path given on the command line and lives
 * outside the repository.
 *
 *   node docs/ui-evidence/technical/capture-api.mjs http://127.0.0.1:4395 <credsFile> <outDir>
 */
import fs from 'node:fs'
import path from 'node:path'

const [baseUrl, credsFile, outDirArg] = process.argv.slice(2)
if (!baseUrl || !credsFile || !outDirArg) {
  console.error('usage: node capture-api.mjs <baseUrl> <credsFile> <outDir>')
  process.exit(2)
}
const outDir = path.resolve(outDirArg)
fs.mkdirSync(outDir, { recursive: true })

const creds = fs.readFileSync(credsFile, 'utf8')
const email = (creds.match(/Email:\s*(\S+)/) || [])[1]
const password = (creds.match(/Password:\s*(\S+)/) || [])[1]
if (!email || !password) {
  console.error('credential file does not contain Email:/Password: lines')
  process.exit(2)
}

const summary = []
const save = (name, status, body, contentType) => {
  const ext = /json/.test(contentType || '') ? 'json' : 'txt'
  const file = path.join(outDir, name + '.' + ext)
  let text = typeof body === 'string' ? body : JSON.stringify(body, null, 2)
  // A session id or CSRF token must never be committed: redact anything cookie-shaped.
  text = text.replace(/"csrf":\s*"[^"]+"/g, '"csrf": "<redacted>"')
  fs.writeFileSync(file, text)
  summary.push({ name, status, bytes: Buffer.byteLength(text), file: path.relative(process.cwd(), file) })
  console.log(String(status).padEnd(4), name + '.' + ext, Buffer.byteLength(text) + ' B')
}

async function call(name, url, { cookie = null, accept = 'application/json' } = {}) {
  const res = await fetch(baseUrl + url, { headers: { accept, ...(cookie ? { cookie } : {}) } })
  const text = await res.text()
  const contentType = res.headers.get('content-type') || ''
  let body = text
  if (/json/.test(contentType)) {
    try { body = JSON.parse(text) } catch { body = text }
  }
  save(name, res.status, body, contentType)
  return { res, body, text }
}

/* 1 — sign in through the API and keep the cookie */
const login = await fetch(baseUrl + '/api/v1/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json' },
  body: JSON.stringify({ email, password }),
})
const loginBody = await login.json().catch(() => ({}))
const setCookie = login.headers.get('set-cookie') || ''
const cookie = setCookie.split(';')[0]
if (!login.ok || !cookie.startsWith('yse_sid=')) {
  save('00-login-refused', login.status, loginBody, 'application/json')
  console.error('login refused: HTTP ' + login.status + ' ' + (loginBody?.error?.code || ''))
  process.exit(1)
}
save('00-login', login.status, { ...loginBody, csrf: '<redacted>' }, 'application/json')

const sites = ['web_iNoEzTBVYD3b', 'web_eWWLhjFZjoij']
const labels = { web_iNoEzTBVYD3b: 'nile-plastics', web_eWWLhjFZjoij: 'delta-packaging' }

/* 2 — anonymous access to the adapter route is refused */
await call('01-technical-anonymous', '/api/v1/websites/' + sites[0] + '/technical')

/* 3 — the endpoint behind the Technical SEO and Schema screens */
for (const id of sites) {
  await call('02-technical-' + labels[id], '/api/v1/websites/' + id + '/technical?limit=500', { cookie })
}

/* 4 — the structure behind the Sitemaps screen */
for (const id of sites) {
  await call('03-sitemap-structure-' + labels[id], '/api/v1/integrations/sitemap?websiteId=' + id, { cookie })
  await call('04-robots-settings-' + labels[id], '/api/v1/integrations/robots?websiteId=' + id, { cookie })
}

/* 5 — the public documents exactly as a crawler gets them (no cookie) */
for (const id of sites) {
  await call('05-sitemap-xml-' + labels[id], '/sitemap.xml?site=' + id, { accept: 'application/xml' })
  await call('06-robots-txt-' + labels[id], '/robots.txt?site=' + id, { accept: 'text/plain' })
}

/* 6 — an unknown website id has no absolute origin: the real 503, not an empty document */
await call('07-sitemap-no-base-url', '/sitemap.xml?site=web_not_a_website', { accept: 'application/xml' })

fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ baseUrl, capturedAt: new Date().toISOString(), files: summary }, null, 2))
console.log('\n' + summary.length + ' responses captured into ' + outDir)
