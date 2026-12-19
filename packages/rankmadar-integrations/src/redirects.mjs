/**
 * The `_redirects` rule file — ONE parser, ONE validator, ONE matcher.
 *
 * This module is the single implementation behind three callers:
 *
 *   • `server/serve.mjs` — the single-site preview server, which both edits the file and now
 *     answers a matching path with its status (301 / 302 / 410);
 *   • `server/api-v1.mjs` — the tenant-scoped manager (`/api/v1/websites/:wid/redirects`) and the
 *     public resolver (`GET /__redirects?site=…&path=…`);
 *   • the tests, which exercise the matcher directly.
 *
 * Before this file existed the parser and its problem list lived inside `serve.mjs` only, so no
 * second server could reuse them without copying. The format did not change:
 *
 *     /old-path  /new-path  301
 *     /temporary /somewhere 302
 *     /removed               410
 *
 * Blank lines and `#` comments are ignored. The status column defaults to 301 when absent. A
 * source may end in `*` to match a prefix (`/docs/*`); an exact source always wins over a prefix.
 * Matching is on the path only, with the trailing slash ignored (`/old` and `/old/` are the same
 * rule) and the root `/` kept distinct.
 */

export const REDIRECT_STATUSES = Object.freeze([301, 302, 410]);
export const DEFAULT_REDIRECT_STATUS = 301;

const SOURCE_OK = /^\//;
const TARGET_OK = /^(\/|https?:\/\/)/i;

/** `/old/` → `/old`; `/` stays `/`. Query strings are never part of a rule source. */
export function normalisePath(value) {
  let p = String(value == null ? '' : value).trim();
  if (!p) return '/';
  const q = p.indexOf('?');
  if (q >= 0) p = p.slice(0, q);
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p || '/';
}

/**
 * Parse the file exactly as the single-site server always has.
 * @returns {{rules: Array<{line:number, from:string, to:string, status:number}>}}
 */
export function parseRedirectsText(text) {
  const rules = [];
  String(text == null ? '' : text).split(/\r?\n/).forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith('#')) return;
    const p = t.split(/\s+/);
    if (p.length < 2) return;
    // `/gone 410` — a two-token line whose second token is a status is a 410 (no target).
    // Without this, a 410 written by the single-site server re-read as "301 to /410".
    if (p.length === 2 && REDIRECT_STATUSES.includes(Number(p[1])) && !/^\//.test(p[1])) {
      rules.push({ line: i + 1, from: p[0], to: '', status: Number(p[1]) });
      return;
    }
    rules.push({ line: i + 1, from: p[0], to: p[1], status: Number(p[2]) || DEFAULT_REDIRECT_STATUS });
  });
  return { rules };
}

/** One rule → the line stored in `_redirects`. A 410 carries no target. */
export function serialiseRedirectRule(rule) {
  const status = REDIRECT_STATUSES.includes(Number(rule && rule.status)) ? Number(rule.status) : DEFAULT_REDIRECT_STATUS;
  const from = String((rule && rule.from) || '').trim();
  if (status === 410) return from + ' 410';
  const to = String((rule && rule.to) || '').trim();
  return from + ' ' + to + ' ' + status;
}

/** All rules → file text (LF; a caller that needs CRLF may join differently). */
export function serialiseRedirects(rules = []) {
  return rules.map(serialiseRedirectRule).join('\n');
}

/**
 * The checks the single-site server performed on every write, plus a status check and duplicate
 * detection so a manager can show the same verdict before and after saving.
 *
 * @returns {Array<{from:string, code:string, problem:string}>}
 */
export function validateRedirectRules(rules = []) {
  const out = [];
  const seen = new Map();
  const byFrom = new Map();
  for (const r of rules) {
    const from = String((r && r.from) || '');
    const to = String((r && r.to) || '');
    const status = Number(r && r.status) || DEFAULT_REDIRECT_STATUS;
    if (seen.has(from)) out.push({ from, code: 'DUPLICATE', problem: 'مصدر مكرر: القاعدة الأولى هي التي تُطبَّق' });
    else seen.set(from, r);
    if (from) byFrom.set(from, { to, status });
    if (!SOURCE_OK.test(from)) out.push({ from, code: 'BAD_SOURCE', problem: 'المصدر يجب أن يبدأ بـ /' });
    if (!REDIRECT_STATUSES.includes(status)) out.push({ from, code: 'BAD_STATUS', problem: 'رمز الحالة يجب أن يكون 301 أو 302 أو 410' });
    if (status !== 410 && !TARGET_OK.test(to)) out.push({ from, code: 'BAD_TARGET', problem: 'الهدف يجب أن يكون مساراً أو رابطاً كاملاً' });
    if (from === to) out.push({ from, code: 'SELF', problem: 'يحوّل إلى نفسه' });
  }
  for (const r of rules) {
    const seenHops = new Set([String(r && r.from)]);
    let cur = String((r && r.to) || '');
    let hops = 0;
    while (byFrom.has(cur) && hops < 10) {
      if (seenHops.has(cur)) { out.push({ from: String(r.from), code: 'LOOP', problem: 'حلقة تحويلات' }); break; }
      seenHops.add(cur);
      cur = byFrom.get(cur).to;
      hops++;
      if (hops >= 3) { out.push({ from: String(r.from), code: 'CHAIN', problem: 'سلسلة أطول من 3 تحويلات' }); break; }
    }
  }
  return out;
}

/**
 * Resolve one request path against parsed rules.
 *
 * Exact sources are considered before prefix sources; within a tier, the first rule in file order
 * wins — the same order a plain `.htaccess` reader would apply. A 410 resolves with no location.
 *
 * @returns {{status:number, location:string|null, from:string, line:number|null}|null}
 */
export function matchRedirect(rules = [], pathname = '/') {
  const path = normalisePath(pathname);
  let prefix = null;
  for (const r of rules || []) {
    const status = REDIRECT_STATUSES.includes(Number(r.status)) ? Number(r.status) : DEFAULT_REDIRECT_STATUS;
    const from = String(r.from || '');
    if (!from) continue;
    if (from.endsWith('*')) {
      if (prefix) continue;
      const base = prefixBase(from);
      if (path === base || base === '/' || path.startsWith(base + '/')) prefix = { rule: r, status, base };
      continue;
    }
    if (normalisePath(from) === path) {
      return { status, location: status === 410 ? null : (String(r.to || '') || null), from, line: r.line == null ? null : r.line };
    }
  }
  if (prefix) {
    const { rule, status, base } = prefix;
    return {
      status,
      location: status === 410 ? null : appendRest(String(rule.to || ''), path, base),
      from: rule.from,
      line: rule.line == null ? null : rule.line,
    };
  }
  return null;
}

/** `/docs/*` → `/docs`; `/*` → `/`. */
function prefixBase(from) {
  const base = String(from || '').slice(0, -1);
  if (!base || base === '/') return '/';
  return base.replace(/\/+$/, '');
}

/** `/docs/*` → `/new`, request `/docs/a/b` → `/new/a/b`; request `/docs` → `/new`. */
function appendRest(target, path, base) {
  if (!target) return null;
  if (base === '/') return String(target).replace(/\/+$/, '') + path;
  const rest = path.slice(base.length);
  if (!rest) return target;
  return String(target).replace(/\/+$/, '') + (rest.startsWith('/') ? rest : '/' + rest);
}

export default {
  REDIRECT_STATUSES,
  DEFAULT_REDIRECT_STATUS,
  parseRedirectsText,
  serialiseRedirectRule,
  serialiseRedirects,
  validateRedirectRules,
  matchRedirect,
  normalisePath,
};
