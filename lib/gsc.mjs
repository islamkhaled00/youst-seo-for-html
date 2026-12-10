/**
 * Google Search Console — the only honest answer to "is it indexed?".
 *
 * No dependencies: a service account JWT is signed with node:crypto and swapped
 * for an access token, then the URL Inspection API tells us, per URL, whether
 * Google indexed it and why.
 *
 * Setup (once):
 *   1. Google Cloud → enable "Search Console API"
 *   2. Create a service account, download its JSON key
 *   3. In Search Console → Settings → Users and permissions → add the service
 *      account email as a user (Full or Restricted is enough to read)
 *   4. GOOGLE_APPLICATION_CREDENTIALS=path\to\key.json (or --key)
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPES = ['https://www.googleapis.com/auth/webmasters.readonly'];
const API = 'https://searchconsole.googleapis.com/webmasters/v3';
const INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function loadKey(keyOrPath) {
  const p = keyOrPath || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!p) throw new Error('لا يوجد مفتاح: مرّر --key أو اضبط GOOGLE_APPLICATION_CREDENTIALS');
  const raw = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : p;
  const key = JSON.parse(raw);
  if (!key.client_email || !key.private_key) throw new Error('ملف المفتاح لا يحتوي client_email/private_key');
  return key;
}

/** Build and sign the JWT assertion (RS256). Exported so it can be tested offline. */
export function buildAssertion(key, opts = {}) {
  const now = Math.floor((opts.now ? opts.now() : Date.now()) / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: key.client_email,
    scope: (opts.scopes || SCOPES).join(' '),
    aud: TOKEN_URL,
    iat: now,
    exp: now + (opts.ttl || 3600),
  };
  const unsigned = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(claims));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = signer.sign(key.private_key, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { assertion: unsigned + '.' + signature, claims };
}

export async function getToken(key, opts = {}) {
  const { assertion } = buildAssertion(key, opts);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('فشل الحصول على التوكن: ' + (j.error_description || j.error || r.status));
  return j.access_token;
}

async function call(url, token, payload) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  const text = await r.text();
  let j = {};
  try { j = JSON.parse(text); } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
  return j;
}

/** Index status for one URL. */
export async function inspectUrl(token, property, url) {
  const j = await call(INSPECT, token, { inspectionUrl: url, siteUrl: property });
  const st = (j.inspectionResult && j.inspectionResult.indexStatusResult) || {};
  return {
    url,
    verdict: st.verdict || '',
    coverageState: st.coverageState || '',
    robotsTxtState: st.robotsTxtState || '',
    indexingState: st.indexingState || '',
    lastCrawl: st.lastCrawlTime || '',
    pageFetchState: st.pageFetchState || '',
    googleCanonical: st.googleCanonical || '',
    userCanonical: st.userCanonical || '',
    crawledAs: st.crawledAs || '',
  };
}

/** Query performance (clicks/impressions) for a date range. */
export async function searchAnalytics(token, property, opts = {}) {
  const end = opts.end || new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const start = opts.start || new Date(Date.now() - 31 * 864e5).toISOString().slice(0, 10);
  const j = await call(API + '/sites/' + encodeURIComponent(property) + '/searchAnalytics/query', token, {
    startDate: start, endDate: end, dimensions: opts.dimensions || ['page'], rowLimit: opts.rowLimit || 100,
  });
  return { start, end, rows: (j.rows || []).map((r) => ({ keys: r.keys, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })) };
}

export async function sitemaps(token, property) {
  const r = await fetch(API + '/sites/' + encodeURIComponent(property) + '/sitemaps', { headers: { authorization: 'Bearer ' + token } });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
  return (j.sitemap || []).map((s) => ({ path: s.path, lastDownloaded: s.lastDownloaded, errors: s.errors, warnings: s.warnings }));
}

export default { loadKey, buildAssertion, getToken, inspectUrl, searchAnalytics, sitemaps };
