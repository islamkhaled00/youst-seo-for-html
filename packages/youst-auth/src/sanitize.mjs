/**
 * Output encoding helpers for the admin surfaces.
 *
 * Rules:
 *   • escape for the context you write into (HTML text, attribute, JSON-in-script)
 *   • never trust imported SEO values; they are data, not markup
 *   • JSON-LD must not be able to close its own <script> element
 */

const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => MAP[c]);
}

export function escapeAttr(value) {
  return escapeHtml(value).replace(/\n/g, '&#10;');
}

/**
 * Safe JSON for embedding inside <script type="application/ld+json">.
 * Escapes `<`, `>` and `&` so `</script>` cannot appear in the payload.
 */
export function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/** Reject javascript:, data:, vbscript: and other dangerous URL schemes. */
export function isSafeUrl(value, { allowRelative = true } = {}) {
  const s = String(value ?? '').trim();
  if (!s) return false;
  if (allowRelative && (s.startsWith('/') || s.startsWith('./') || s.startsWith('../'))) return !s.includes('\u0000');
  try {
    const u = new URL(s);
    return SAFE_SCHEMES.has(u.protocol.toLowerCase());
  } catch { return false; }
}

const BLOCK_TAGS = /<\s*\/?\s*(script|iframe|object|embed|link|meta|base|form|input|button|style)\b[^>]*>/gi;
const DANGEROUS_ATTR = /\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const JS_URL_ATTR = /\s+(href|src)\s*=\s*("|')\s*(javascript|vbscript|data)\s*:[^"']*\2/gi;

/**
 * Conservative sanitiser for admin-side HTML previews.
 * It removes active content but keeps the page's real markup shape — no
 * destructive re-serialisation of the customer's document.
 */
export function sanitizeHtml(html) {
  return String(html ?? '')
    .replace(BLOCK_TAGS, '')
    .replace(DANGEROUS_ATTR, '')
    .replace(JS_URL_ATTR, '')
    .replace(/<a\b([^>]*)>/gi, (m, attrs) => '<a' + attrs.replace(/\s+target\s*=\s*("|')[^"']*\1/gi, '') + ' rel="noopener noreferrer">');
}

export default { escapeHtml, escapeAttr, safeJsonForScript, isSafeUrl, sanitizeHtml };
