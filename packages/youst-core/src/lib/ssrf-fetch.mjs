/**
 * Crawler-style page fetcher with SSRF protection.
 *
 * Why not `fetch()`: global fetch cannot pin the resolved IP, so a hostname can
 * resolve to a public address on the first lookup and to 127.0.0.1 on the second
 * (DNS rebinding). Here we resolve once, validate EVERY address, and hand the
 * validated IP to the socket via a custom `lookup`, so the connection cannot be
 * re-pointed after validation.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

const MAX_BYTES_DEFAULT = 6 * 1024 * 1024;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/** Hostnames that must never be reachable, whatever DNS says. */
const BLOCKED_HOSTNAMES = new Set([
  'metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data',
  '169.254.169.254', '100.100.100.200', 'fd00:ec2::254',
]);

/* ------------------------------------------------------------------ *
 * Address classification
 * ------------------------------------------------------------------ */

const v4ToInt = (ip) => ip.split('.').reduce((a, o) => (a * 256) + Number(o), 0);

const V4_RANGES = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4], ['255.255.255.255', 32],
].map(([base, bits]) => {
  const size = 2 ** (32 - bits);
  const start = v4ToInt(base);
  return { start, end: start + size - 1 };
});

function isPrivateV4(ip) {
  const n = v4ToInt(ip);
  return V4_RANGES.some((r) => n >= r.start && n <= r.end);
}

function isPrivateV6(raw) {
  const ip = raw.toLowerCase().split('%')[0];
  if (ip === '::' || ip === '::1') return true;
  if (/^::ffff:/.test(ip)) return isPrivateV4(v4FromMapped(ip));   // IPv4-mapped (dotted or hex)
  if (/^f[cd]/.test(ip)) return true;                          // fc00::/7 unique-local
  if (/^fe[89ab]/.test(ip)) return true;                       // fe80::/10 link-local
  if (/^ff/.test(ip)) return true;                             // ff00::/8 multicast
  if (ip.startsWith('2001:db8:')) return true;                 // documentation
  return false;
}

/** `::ffff:127.0.0.1` or `::ffff:7f00:1` → dotted IPv4. */
function v4FromMapped(ip) {
  const tail = ip.replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(tail)) return tail;
  const [a, b] = tail.split(':');
  const hi = parseInt(a || '0', 16);
  const lo = parseInt(b || '0', 16);
  return [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.');
}

/** True when the address must not be contacted (loopback, private, metadata…). */
export function isPrivateAddress(ip) {
  const clean = String(ip).split('%')[0].replace(/^\[|\]$/g, '');
  const family = net.isIP(clean);
  if (family === 4) return isPrivateV4(clean);
  if (family === 6) return isPrivateV6(clean);
  return true; // unparseable → refuse
}

/**
 * Validate a URL and resolve it to a pinned IP.
 * Returns { url, address, family } or throws with a readable code.
 * `allowPrivate: true` is the explicit local-development escape hatch.
 */
export async function assertSafeUrl(input, opts = {}) {
  let u;
  try { u = new URL(String(input)); } catch { throw code('EINVALID', 'رابط غير صالح: ' + input); }

  if (!ALLOWED_PROTOCOLS.has(u.protocol)) throw code('EPROTO', 'بروتوكول غير مسموح: ' + u.protocol);

  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host)) throw code('EBLOCKED', 'عنوان محجوب: ' + host);

  const literal = net.isIP(host);
  if (literal) {
    if (!opts.allowPrivate && isPrivateAddress(host)) throw code('EBLOCKED', 'شبكة خاصة/محلية محجوبة: ' + host);
    return { url: u.toString(), address: host, family: literal };
  }

  const addrs = await lookupAll(host);
  if (!addrs.length) throw code('EDNS', 'لا يمكن حل الاسم: ' + host);
  if (!opts.allowPrivate) {
    for (const a of addrs) {
      if (isPrivateAddress(a.address)) throw code('EBLOCKED', 'الاسم ' + host + ' يُحلّ إلى عنوان محجوب: ' + a.address);
    }
  }
  return { url: u.toString(), address: addrs[0].address, family: addrs[0].family };
}

function lookupAll(host) {
  return new Promise((resolve, reject) => {
    dns.lookup(host, { all: true, verbatim: true }, (err, list) => (err ? reject(code('EDNS', err.message)) : resolve(list || [])));
  });
}

function code(c, message) {
  const e = new Error(message);
  e.code = c;
  return e;
}

/* ------------------------------------------------------------------ *
 * Fetch
 * ------------------------------------------------------------------ */

function pinnedLookup(pinned) {
  return (_hostname, options, cb) => {
    if (typeof options === 'function') { cb = options; options = {}; }
    if (options && options.all) return cb(null, [{ address: pinned.address, family: pinned.family }]);
    return cb(null, pinned.address, pinned.family);
  };
}

function once(url, pinned, opts) {
  const mod = url.startsWith('https:') ? httpsRequest : httpRequest;
  const maxBytes = Number(opts.maxBytes) || MAX_BYTES_DEFAULT;
  const timeout = Number(opts.timeout) || 15000;

  return new Promise((resolve, reject) => {
    const req = mod(url, {
      method: opts.method || 'GET',
      lookup: pinnedLookup(pinned),
      headers: Object.assign({
        'user-agent': opts.userAgent || 'YoustSEO/1.0 (+audit)',
        accept: 'text/html,application/xhtml+xml',
        'accept-encoding': 'identity',
      }, opts.headers || {}),
      timeout,
    }, (res) => {
      const chunks = [];
      let total = 0;
      let truncated = false;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          truncated = true;
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      const done = () => resolve({ res, body: Buffer.concat(chunks), total, truncated });
      res.on('end', done);
      res.on('close', () => { if (truncated) done(); });
      res.on('error', (e) => (truncated ? done() : reject(e)));
    });
    req.on('timeout', () => req.destroy(code('ETIMEDOUT', 'انتهت المهلة (' + timeout + 'ms)')));
    req.on('error', reject);
    req.end();
  });
}

export async function fetchPage(input, opts = {}) {
  const maxHops = Number(opts.maxRedirects ?? 8);
  const maxBytes = Number(opts.maxBytes) || MAX_BYTES_DEFAULT;
  const chain = [];
  let current = String(input);
  let last = null;

  for (let hop = 0; hop <= maxHops; hop++) {
    const safe = await assertSafeUrl(current, opts);      // validated + pinned on every hop
    last = await once(safe.url, { address: safe.address, family: safe.family }, Object.assign({}, opts, { maxBytes }));
    const loc = last.res.headers.location;
    if ([301, 302, 303, 307, 308].includes(last.res.statusCode) && loc) {
      const next = new URL(loc, current).toString();
      chain.push({ from: current, to: next, status: last.res.statusCode });
      if (next === current) break;
      current = next;
      continue;                                            // the next hop is validated too
    }
    break;
  }

  const headers = {};
  for (const [k, v] of Object.entries(last.res.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
  const type = headers['content-type'] || '';
  let html = '';
  if (/text\/html|application\/xhtml/i.test(type) || !type) {
    html = last.body.subarray(0, maxBytes).toString('utf8');
  }

  const meta = {
    url: String(input),
    finalUrl: current,
    status: last.res.statusCode,
    redirects: chain,
    redirectLoop: chain.length > maxHops,
    headers,
    contentType: type,
    compressed: /gzip|br/.test(headers['content-encoding'] || ''),
    xRobots: headers['x-robots-tag'] || '',
    html,
    bytes: Buffer.byteLength(html, 'utf8'),
    truncated: last.truncated,
    title: first(html, /<title[^>]*>([\s\S]*?)<\/title>/i),
    description: first(html, /<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)/i),
    canonical: first(html, /<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)/i),
    lang: first(html, /<html[^>]*lang=["']([^"']*)/i),
  };
  meta.verdict = verdict(meta);
  return meta;
}

function first(s, re) { const m = String(s).match(re); return m ? m[1].trim() : ''; }

/** Transport-level indexability, independent of what the HTML claims. */
function verdict(m) {
  const out = { indexable: true, reasons: [] };
  if (m.status !== 200) { out.indexable = false; out.reasons.push('HTTP ' + m.status); }
  if (/noindex/i.test(m.xRobots)) { out.indexable = false; out.reasons.push('X-Robots-Tag: noindex'); }
  if (m.redirects.length > 3) out.reasons.push('سلسلة تحويلات طويلة (' + m.redirects.length + ')');
  if (m.redirectLoop) { out.indexable = false; out.reasons.push('حلقة تحويلات'); }
  if (!m.canonical) out.reasons.push('لا يوجد canonical في HTML');
  else if (m.canonical && m.finalUrl && !samePath(m.canonical, m.finalUrl)) out.reasons.push('canonical يشير لرابط آخر: ' + m.canonical);
  if (!m.title) out.reasons.push('لا يوجد <title>');
  return out;
}

function samePath(a, b) {
  try { const x = new URL(a), y = new URL(b); return x.host + x.pathname.replace(/\/$/, '') === y.host + y.pathname.replace(/\/$/, ''); }
  catch { return false; }
}

export default { fetchPage, assertSafeUrl, isPrivateAddress };
