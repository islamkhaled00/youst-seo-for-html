/**
 * Input adapter #2: audit a URL, not a file.
 *
 * Reading local files cannot see status codes, X-Robots-Tag, canonical headers,
 * redirect chains or compression. This module fetches a page the way a crawler
 * does and returns both the HTML and the transport facts, so analysers can tell
 * "the page says index" from "the server says noindex".
 */
const MAX_BYTES = 6 * 1024 * 1024;

export async function fetchPage(input, opts = {}) {
  const timeout = Number(opts.timeout) || 15000;
  const maxHops = Number(opts.maxRedirects ?? 8);
  const chain = [];
  let url = String(input);
  let res = null;

  for (let hop = 0; hop <= maxHops; hop++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: ctl.signal,
        headers: { 'user-agent': opts.userAgent || 'YoustSEO/1.0 (+audit)', accept: 'text/html,application/xhtml+xml' },
      });
    } finally { clearTimeout(t); }

    const loc = res.headers.get('location');
    if ([301, 302, 303, 307, 308].includes(res.status) && loc) {
      const next = new URL(loc, url).toString();
      chain.push({ from: url, to: next, status: res.status });
      if (next === url) break;
      url = next;
      continue;
    }
    break;
  }

  const headers = {};
  for (const [k, v] of res.headers.entries()) headers[k.toLowerCase()] = v;
  const type = headers['content-type'] || '';
  let html = '';
  if (/text\/html|application\/xhtml/i.test(type) || !type) {
    const buf = Buffer.from(await res.arrayBuffer());
    html = buf.subarray(0, MAX_BYTES).toString('utf8');
  }

  const meta = {
    url: String(input),
    finalUrl: url,
    status: res.status,
    redirects: chain,
    redirectLoop: chain.length > maxHops,
    headers,
    contentType: type,
    compressed: /gzip|br/.test(headers['content-encoding'] || ''),
    xRobots: headers['x-robots-tag'] || '',
    html,
    bytes: Buffer.byteLength(html, 'utf8'),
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

export default { fetchPage };
