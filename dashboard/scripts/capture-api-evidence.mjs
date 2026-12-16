/**
 * Evidence capture: real API responses the RankMadar shell consumes.
 *
 * Reads the demo administrator credentials from the file the demo created outside the repo
 * (never copied in, never printed), logs in through the product's own endpoint, and writes the
 * responses — with the CSRF token redacted — to docs/ui-evidence/uxa/api/.
 *
 * Usage: node scripts/capture-api-evidence.mjs <baseUrl> <credsFile> <outDir>
 */
import fs from 'node:fs'
import path from 'node:path'

const [baseUrl, credsFile, outDir] = process.argv.slice(2)
if (!baseUrl || !credsFile || !outDir) {
  console.error('usage: node scripts/capture-api-evidence.mjs <baseUrl> <credsFile> <outDir>')
  process.exit(2)
}

const creds = fs.readFileSync(credsFile, 'utf8')
const email = (creds.match(/^Email:\s*(\S+)/m) || [])[1]
const password = (creds.match(/^Password:\s*(\S+)/m) || [])[1]
if (!email || !password) {
  console.error('cannot read Email/Password from the credentials file')
  process.exit(2)
}

fs.mkdirSync(outDir, { recursive: true })

let cookie = ''
function remember(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : []
  for (const line of raw) {
    const pair = line.split(';')[0]
    if (pair.includes('=')) cookie = pair
  }
}

async function call(label, url, init = {}) {
  const started = Date.now()
  const res = await fetch(baseUrl + url, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(init.headers || {}),
    },
  })
  remember(res)
  const text = await res.text()
  let body
  try { body = JSON.parse(text) } catch { body = text.slice(0, 400) }
  if (body && typeof body === 'object' && body.csrf) body.csrf = '[redacted]'
  const record = { label, method: init.method || 'GET', url, status: res.status, ms: Date.now() - started, body }
  fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(record, null, 2) + '\n')
  console.log(label.padEnd(18), res.status, url)
  return body
}

const login = await call('01-login', '/api/v1/auth/login', {
  method: 'POST',
  body: JSON.stringify({ email, password }),
})
if (!login || !login.user) {
  console.error('login did not return a user')
  process.exit(1)
}

const me = await call('02-me', '/api/v1/auth/me')
const sites = await call('03-admin-sites', '/api/admin/sites?limit=100')
const siteId = sites?.rows?.[0]?.id
if (siteId) {
  await call('04-admin-site-detail', '/api/admin/sites/' + encodeURIComponent(siteId))
  const pages = await call('05-pages', '/api/v1/websites/' + encodeURIComponent(siteId) + '/pages?limit=500')
  const pageId = pages?.rows?.[0]?.id
  if (pageId) {
    await call('06-page', '/api/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId))
    await call('07-page-revisions', '/api/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId) + '/revisions')
  }
  await call('08-site-settings', '/api/v1/websites/' + encodeURIComponent(siteId) + '/settings')
}
await call('09-github-installations', '/api/v1/github/installations')
await call('10-health', '/api/v1/health')
await call('11-anonymous-sites', '/api/admin/sites?limit=1', { headers: { cookie: '' } })

const users = me?.user ? 'ok' : 'missing'
console.log('captured for user:', users, '· sites:', (sites?.rows || []).length)
