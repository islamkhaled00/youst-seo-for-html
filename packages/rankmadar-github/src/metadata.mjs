/**
 * The proposed metadata change.
 *
 * Input: the file as it exists on the default branch, the repository structure the discovery
 * step reported, and the independent analyser's verdict for that page's content.
 * Output: either a concrete rewrite (same file, only the metadata tags touched) or an explicit
 * refusal naming why this file cannot be changed safely.
 *
 * The HTML writer is the EXISTING one (`packages/rankmadar-core/src/engine/patch.js` — the same
 * head writer the engine and `rankmadar apply` use): only the given fields are touched, an
 * existing tag is updated in place, a missing one is inserted, duplicates collapse, and any
 * field that is not part of the proposal is left byte-identical. Nothing here re-implements it.
 *
 * (`patchHtml` — not `setHead` — is the correct writer: `setHead` *removes* every field it is
 * not given, which would silently strip canonical/robots/og/twitter tags from the page.)
 *
 * For Next.js sources there is no `<head>` block to patch, so a second, narrower writer edits a
 * LITERAL metadata surface only — `export const metadata = { title: '…', description: '…' }`
 * or a literal `<title>` / `<meta name="description">` in JSX. If the value is an expression
 * (a template string, a variable, a function call) the file is refused, because a rewrite that
 * cannot be verified is not a change we are allowed to propose.
 */
// Bare package specifier, not `../../rankmadar-core/src/…`: from node_modules the relative form
// resolves to `@rankmadar/rankmadar-core`, which is not a package. `@rankmadar/core` exposes
// `./engine/*` → `./src/engine/*` for exactly this import.
import patch from '@rankmadar/core/engine/patch.js';

const { patchHtml } = patch;

const MAX_TITLE = 60;
const MAX_DESCRIPTION = 158;

const fail = (code, message) => Object.assign(new Error(message), { code });

/* ------------------------------------------------------------------ reading ---- */

const decode = (s) => String(s == null ? '' : s)
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim();

/** Title and description as the file declares them, using the same patterns the writer targets. */
export function extractMetadata(source) {
  const s = String(source == null ? '' : source);
  const title = (s.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const desc = (s.match(/<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>/i) || [])[0];
  const descContent = desc ? (desc.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1] : undefined;
  // Next.js: `export const metadata = { title: '…', description: '…' }`
  const literalTitle = title != null ? title : (s.match(/\btitle\s*:\s*(['"])((?:(?!\1)[\s\S])*)\1/) || [])[2];
  const literalDesc = descContent != null ? descContent : (s.match(/\bdescription\s*:\s*(['"])((?:(?!\1)[\s\S])*)\1/) || [])[2];
  return {
    title: literalTitle == null ? null : decode(literalTitle),
    description: literalDesc == null ? null : decode(literalDesc),
    lang: (s.match(/<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i) || [])[1] || null,
    hasHead: /<head\b[^>]*>/i.test(s),
    hasMetadataExport: /\bexport\s+const\s+metadata\s*(?::[^=]+)?=/i.test(s),
  };
}

/** Body text with scripts/styles removed — the analyser's content input. */
export function htmlToText(source) {
  const s = String(source == null ? '' : source);
  const body = (s.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || s;
  return decode(body
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' '));
}

export function extractHeadings(source) {
  const out = [];
  const re = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
  let m;
  while ((m = re.exec(String(source == null ? '' : source)))) {
    const text = decode(m[2].replace(/<[^>]+>/g, ' '));
    if (text) out.push({ level: Number(m[1]), text });
  }
  return out;
}

/** The first real paragraph — the source of a generated description. */
export function firstParagraph(source) {
  const body = (String(source == null ? '' : source).match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || String(source || '');
  const p = body.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  if (p) {
    const text = decode(p[1].replace(/<[^>]+>/g, ' '));
    if (text.length >= 20) return text;
  }
  return htmlToText(body);
}

/** Trim to `max` characters at a word boundary, never mid-word, never below 20 characters. */
export function trimTo(text, max) {
  const s = String(text == null ? '' : text).trim().replace(/\s+/g, ' ');
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const atSpace = cut.lastIndexOf(' ');
  const out = (atSpace >= 20 ? cut.slice(0, atSpace) : cut).replace(/[\s,;:.–—-]+$/, '');
  return out;
}

/* ------------------------------------------------------------------ proposal ---- */

/**
 * Compute the proposal for one file.
 *
 * @param {object} o
 * @param {string} o.source      the file content from the default branch
 * @param {string} o.structure   discovery verdict: static | express | next-app | next-pages
 * @param {object} o.analysis    result of analyzeIndependent()
 * @param {string} [o.keyphrase]
 * @returns {{changed:string[], before:object, after:object, content:string, notes:string[]}|{skipped:string}}
 */
export function proposeMetadata({ source, structure, analysis = {}, keyphrase = '' } = {}) {
  const before = extractMetadata(source);
  const rows = new Map(((analysis && analysis.contentAssessments) || []).map((r) => [r.id, r]));
  const notes = [];

  const headings = extractHeadings(source);
  const h1 = (headings.find((h) => h.level === 1) || {}).text || '';
  const paragraph = firstParagraph(source);
  const text = htmlToText(source);

  const after = { title: before.title, description: before.description };

  // ---- title -----------------------------------------------------------------
  const titleState = rows.get('title') ? rows.get('title').state : null;
  if (!before.title || titleState === 'missing') {
    const base = h1 || (keyphrase ? titleCase(keyphrase) : '') || trimTo(paragraph, MAX_TITLE);
    if (base) { after.title = trimTo(base, MAX_TITLE); notes.push('title: missing → derived from ' + (h1 ? '<h1>' : keyphrase ? 'keyphrase' : 'body text')); }
  } else if (before.title.length > MAX_TITLE) {
    after.title = trimTo(before.title, MAX_TITLE);
    notes.push('title: ' + before.title.length + ' chars → ' + after.title.length + ' (limit ' + MAX_TITLE + ')');
  } else if (titleState && titleState !== 'good' && h1 && !before.title.toLowerCase().includes(h1.toLowerCase().slice(0, 12))) {
    // The analyser says the title is weak and the page's own <h1> is not reflected in it.
    after.title = trimTo(h1, MAX_TITLE);
    notes.push('title: analyser state "' + titleState + '" → aligned with <h1>');
  }

  // ---- description -----------------------------------------------------------
  const descState = rows.get('description') ? rows.get('description').state : null;
  if (!before.description || descState === 'missing') {
    const candidate = trimTo(paragraph, MAX_DESCRIPTION);
    if (candidate.length >= 20) { after.description = candidate; notes.push('description: missing → derived from the first paragraph'); }
  } else if (before.description.length > MAX_DESCRIPTION + 2) {
    after.description = trimTo(before.description, MAX_DESCRIPTION);
    notes.push('description: ' + before.description.length + ' chars → ' + after.description.length + ' (limit ' + MAX_DESCRIPTION + ')');
  }

  const changed = ['title', 'description'].filter((k) => (after[k] || null) !== (before[k] || null));
  if (!changed.length) return { skipped: 'metadata already within limits' };
  if (before.title === after.title && before.description === after.description) return { skipped: 'no change' };

  // ---- write -----------------------------------------------------------------
  const written = structure === 'next-app' || structure === 'next-pages'
    ? writeNextSource(source, { title: changed.includes('title') ? after.title : undefined, description: changed.includes('description') ? after.description : undefined })
    : writeHtml(source, { title: changed.includes('title') ? after.title : undefined, description: changed.includes('description') ? after.description : undefined });

  if (written.skipped) return { skipped: written.skipped };
  if (written.content === source) return { skipped: 'writer produced identical content' };

  // A proposal is only valid if the new file still declares exactly what we intended.
  const verify = extractMetadata(written.content);
  for (const key of changed) {
    const expected = after[key];
    if (verify[key] !== expected) {
      return { skipped: 'verification failed for ' + key + ' (wrote "' + String(verify[key]).slice(0, 40) + '")' };
    }
  }

  return {
    changed,
    before: { title: before.title, description: before.description },
    after: { title: verify.title, description: verify.description },
    content: written.content,
    notes,
    evidence: {
      h1: h1 || null,
      words: (analysis && analysis.measurements && analysis.measurements.words) || (text ? text.split(/\s+/).filter(Boolean).length : 0),
      scores: (analysis && analysis.scores) || null,
      titleState,
      descriptionState: descState,
    },
  };
}

/** Static/Express HTML (and any full document): the existing head writer. */
function writeHtml(source, values) {
  if (!/<head\b[^>]*>/i.test(source)) return { skipped: 'no <head> block in this file' };
  const fields = {};
  if (values.title !== undefined) fields.title = values.title;
  if (values.description !== undefined) fields.description = values.description;
  const out = patchHtml(source, fields);
  if (out.error) return { skipped: out.error };
  if (!out.changes || !out.changes.length) return { skipped: 'head writer reported no change' };
  return { content: out.html, changes: out.changes };
}

/**
 * Next.js source: edit a literal metadata surface, refuse everything else.
 *   • `export const metadata = { title: '…', description: '…' }` — replace the literal, or insert
 *     the key into the object when the field is absent;
 *   • otherwise a literal `<title>` / `<meta name="description" content="…">` in JSX.
 */
export function writeNextSource(source, values = {}) {
  let out = String(source);
  let touched = false;
  const block = findMetadataBlock(out);

  if (block) {
    let body = out.slice(block.start, block.end);
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) continue;
      const re = new RegExp('(\\b' + key + '\\s*:\\s*)([\'"`])((?:\\\\.|(?!\\2)[\\s\\S])*)\\2');
      const literal = re.exec(body);
      if (literal) {
        // Only a plain string literal is editable: nothing with ${…} interpolation.
        if (literal[3].includes('${')) return { skipped: key + ' is a template literal — not editable safely' };
        body = body.replace(re, (_m, pre, q) => pre + JSON.stringify(String(value)));
        touched = true;
      } else if (new RegExp('\\b' + key + '\\s*:').test(body)) {
        return { skipped: key + ' is an expression, not a string literal — not editable safely' };
      } else {
        // insert right after the opening brace of the object
        body = body.replace(/\{/, '{\n  ' + key + ': ' + JSON.stringify(String(value)) + ',');
        touched = true;
      }
    }
    if (!touched) return { skipped: 'metadata object has no editable field' };
    return { content: out.slice(0, block.start) + body + out.slice(block.end) };
  }

  // JSX literal tags
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
  if (values.title !== undefined) {
    if (/<title\b[^>]*>[\s\S]*?<\/title>/i.test(out)) { out = out.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, '<title>' + esc(values.title) + '</title>'); touched = true; } else return { skipped: 'no literal <title> to edit' };
  }
  if (values.description !== undefined) {
    const re = /<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>/i;
    if (re.test(out)) { out = out.replace(re, '<meta name="description" content="' + escAttr(values.description) + '" />'); touched = true; } else return { skipped: 'no literal meta description to edit' };
  }
  return touched ? { content: out } : { skipped: 'nothing editable in this source file' };
}

/** Bounds of the `export const metadata = { … }` object literal (brace-balanced). */
export function findMetadataBlock(source) {
  const m = /\bexport\s+const\s+metadata\s*(?::[^=]+)?=\s*\{/.exec(source);
  if (!m) return null;
  const start = m.index + m[0].length - 1;          // index of '{'
  let depth = 0;
  let inString = null;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (ch === '\\') { i++; continue; }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inString = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return { start, end: i + 1 }; }
  }
  return null;
}

const titleCase = (s) => String(s).replace(/\b[a-z]/g, (c) => c.toUpperCase());

export default {
  extractMetadata, htmlToText, extractHeadings, firstParagraph, trimTo,
  proposeMetadata, writeNextSource, findMetadataBlock, MAX_TITLE, MAX_DESCRIPTION,
};

export { fail as metadataError };
