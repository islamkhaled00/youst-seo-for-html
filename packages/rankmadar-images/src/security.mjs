/**
 * Security primitives for the image surface — the single place where a path, a byte string or a
 * URL is refused.
 *
 * The rules exist because an image route is the easiest place in a CMS to turn "read this file"
 * into "read any file" and "fetch this picture" into "make the server call my host":
 *
 *   • a path is only ever resolved INSIDE a registered website root, after decoding and after
 *     symlinks are resolved (`..`, `%2e%2e`, absolute paths, drive letters and NUL bytes are refused
 *     rather than "cleaned");
 *   • nothing is fetched over the network. A remote `<img src>` is reported as `remote`, never
 *     requested — that is the SSRF refusal, and it is a missing feature on purpose;
 *   • the file type is decided by the SIGNATURE, not by the extension, and an image type this
 *     module cannot decode is refused instead of being handed to the optimiser;
 *   • bytes and decoded pixels are both capped before an image is decoded (a 20 KB PNG can decode
 *     to 400 megapixels), and a semaphore bounds how many decodes run at once.
 */
import fs from 'node:fs';
import path from 'node:path';

/** One place for every limit the image module enforces. Overridable per call, never silently. */
export const DEFAULT_LIMITS = Object.freeze({
  /** largest source file the optimiser will read */
  maxBytes: 8 * 1024 * 1024,
  /** largest JSON request body for the image routes */
  maxRequestBytes: 1 * 1024 * 1024,
  /** largest decoded pixel count accepted from an image header (40 MP) */
  maxPixels: 40 * 1000 * 1000,
  /** largest number of page files one discovery pass will open */
  maxPages: 5000,
  /** largest number of images one audit will carry */
  maxImages: 5000,
  /** how many files are decoded at once */
  concurrency: 4,
  /** the "oversized file" assessment threshold */
  oversizeBytes: 300 * 1024,
  /** largest request body a page HTML file may be (a page is not a 50 MB file) */
  maxHtmlBytes: 8 * 1024 * 1024,
});

/**
 * The formats this module will decode or emit. `svg` is deliberately absent: an SVG is a document
 * with script hooks, not a bitmap, and re-encoding one silently is how a logo becomes a security
 * bug. It is served with a locked-down CSP and refused by the optimiser.
 */
export const RASTER_FORMATS = Object.freeze(['jpeg', 'png', 'webp', 'avif', 'gif']);

/** Magic-byte table. `format` is the truth; the extension is only ever compared against it. */
const SIGNATURES = [
  { format: 'jpeg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { format: 'png', mime: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' },
  { format: 'gif', mime: 'image/gif', test: (b) => b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8' },
  { format: 'webp', mime: 'image/webp', test: (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
  { format: 'avif', mime: 'image/avif', test: (b) => b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp' && /^(avif|avis|mif1|msf1)$/.test(b.toString('latin1', 8, 12)) },
  { format: 'bmp', mime: 'image/bmp', test: (b) => b.length > 2 && b[0] === 0x42 && b[1] === 0x4d },
  { format: 'tiff', mime: 'image/tiff', test: (b) => b.length > 4 && (b.toString('latin1', 0, 4) === 'II*\u0000' || b.toString('latin1', 0, 4) === 'MM\u0000*') },
];

const SVG_HEAD = /^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i;

/**
 * The declared type of a byte string, from its signature.
 * @returns {{ ok: true, format: string, mime: string } | { ok: false, code: string, reason: string }}
 */
export function sniffImage(buffer, { allowSvg = true } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { ok: false, code: 'EEMPTY', reason: 'empty file' };
  for (const sig of SIGNATURES) {
    if (sig.test(buffer)) return { ok: true, format: sig.format, mime: sig.mime };
  }
  if (allowSvg) {
    const head = buffer.toString('utf8', 0, Math.min(buffer.length, 512));
    if (SVG_HEAD.test(head)) return { ok: true, format: 'svg', mime: 'image/svg+xml' };
  }
  const head = buffer.toString('utf8', 0, 16).replace(/[^\x20-\x7e]/g, '.');
  return { ok: false, code: 'EMIME', reason: 'the file signature is not an image (' + JSON.stringify(head) + ')' };
}

/** `hero.jpg` → `jpg`; `/a/b.JPG?x=1` → `jpg`. Never used to decide the type — only to compare. */
export function extensionOf(value) {
  const clean = String(value == null ? '' : value).split('#')[0].split('?')[0];
  const base = clean.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** `IMG_2043.JPG` → `IMG_2043`. Also strips a trailing `-scaled`/`-e169…` WordPress suffix. */
export function stemOf(value) {
  const clean = String(value == null ? '' : value).split('#')[0].split('?')[0];
  const base = (clean.split('/').pop() || '').replace(/[-_](?:scaled|rotated|\d{10,})$/i, '');
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/**
 * A path relative to a site root, or a refusal. Order matters: decode first, then look at what the
 * decoded text actually is.
 *
 * @returns {{ ok: true, rel: string, segments: string[] } | { ok: false, code: string, reason: string }}
 */
export function safeRelativePath(raw) {
  const input = String(raw == null ? '' : raw).trim();
  if (!input) return { ok: false, code: 'EEMPTY', reason: 'empty path' };
  if (input.length > 2048) return { ok: false, code: 'ETOOLONG', reason: 'path longer than 2048 characters' };
  if (input.includes('\u0000') || /%00/i.test(input)) return { ok: false, code: 'ENULL', reason: 'NUL byte in path' };

  let decoded = input;
  if (/%[0-9a-fA-F]{2}/.test(decoded)) {
    try { decoded = decodeURIComponent(decoded); }
    catch { return { ok: false, code: 'EENCODING', reason: 'malformed percent-encoding' }; }
    if (decoded.includes('\u0000')) return { ok: false, code: 'ENULL', reason: 'NUL byte in decoded path' };
  }

  const noFragment = decoded.split('#')[0];
  const noQuery = noFragment.split('?')[0];
  const unified = noQuery.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(unified)) return { ok: false, code: 'EABS', reason: 'drive-letter path' };
  if (unified.startsWith('//')) return { ok: false, code: 'EABS', reason: 'UNC path' };
  const withoutLeading = unified.replace(/^\/+/, '');
  if (!withoutLeading) return { ok: false, code: 'EEMPTY', reason: 'path resolves to the site root' };

  const segments = withoutLeading.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.') return { ok: false, code: 'EBADSEGMENT', reason: 'empty or "." segment in path' };
    if (segment === '..') return { ok: false, code: 'ETRAVERSAL', reason: '".." segment in path' };
    if (segment.length > 255) return { ok: false, code: 'ETOOLONG', reason: 'segment longer than 255 characters' };
  }
  // Control characters never belong in a served path (and one of them is how a header is split).
  if (/[\u0000-\u001f\u007f]/.test(withoutLeading)) return { ok: false, code: 'ECONTROL', reason: 'control character in path' };
  return { ok: true, rel: segments.join('/'), segments };
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/**
 * A file name this module may WRITE. Narrow on purpose: an output name is derived from the input
 * name, so it inherits whatever the author typed — which is exactly why it is validated here.
 */
export function isSafeFileName(name) {
  const value = String(name == null ? '' : name);
  if (!value || value.length > 140) return false;
  if (value.startsWith('.') || value.endsWith('.') || value.endsWith(' ')) return false;
  if (/[\u0000-\u001f\u007f<>:"/\\|?*]/.test(value)) return false;
  if (WINDOWS_RESERVED.test(value)) return false;
  return /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(value);
}

/**
 * Resolve a site-relative path against a website root, refusing everything that leaves it.
 *
 * Two containment checks: the lexical one (before touching the disk, so a traversal never becomes a
 * stat) and the realpath one (so a symlink inside the root cannot point outside it).
 *
 * @returns {{ ok: true, abs: string, rel: string } | { ok: false, code: string, reason: string }}
 */
export function resolveInsideRoot(root, rawPath, { mustExist = false } = {}) {
  const rootValue = String(root == null ? '' : root).trim();
  if (!rootValue) return { ok: false, code: 'ENOROOT', reason: 'this website has no filesystem root registered' };
  let rootAbs;
  try { rootAbs = fs.realpathSync(path.resolve(rootValue)); }
  catch { return { ok: false, code: 'ENOROOT', reason: 'the registered root does not exist on this server' }; }

  const rel = safeRelativePath(rawPath);
  if (!rel.ok) return rel;

  const candidate = path.resolve(rootAbs, ...rel.segments);
  if (!isInside(rootAbs, candidate)) return { ok: false, code: 'ETRAVERSAL', reason: 'path leaves the website root' };
  if (!fs.existsSync(candidate)) {
    return mustExist
      ? { ok: false, code: 'ENOENT', reason: 'no such file inside the website root' }
      : { ok: true, abs: candidate, rel: rel.rel };
  }
  let real;
  try { real = fs.realpathSync(candidate); }
  catch { return { ok: false, code: 'ENOENT', reason: 'path cannot be resolved' }; }
  // A symlink that leaves the root is the same escape as ".." — refuse it for read AND for write.
  if (!isInside(rootAbs, real)) return { ok: false, code: 'ESYMLINK', reason: 'a symbolic link points outside the website root' };
  return { ok: true, abs: real, rel: rel.rel };
}

function isInside(rootAbs, candidate) {
  const a = path.resolve(rootAbs);
  const b = path.resolve(candidate);
  if (a === b) return true;
  return b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

/** The host of an absolute or protocol-relative URL, lower-cased; '' when there is none. */
export function hostOf(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (raw.startsWith('//')) return raw.slice(2).split('/')[0].toLowerCase();
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)/i.exec(raw);
  return m ? m[2].toLowerCase() : '';
}

/** Files that must never be produced by an optimisation run. */
export function assertOutputName(abs) {
  const base = path.basename(abs);
  if (!isSafeFileName(base)) {
    const e = new Error('unsafe output file name: ' + JSON.stringify(base));
    e.code = 'ENAME';
    throw e;
  }
  return true;
}

/** Cap how many decodes run at once. Deterministic: the queue is FIFO and every task settles. */
export function createLimiter(concurrency = DEFAULT_LIMITS.concurrency) {
  const size = Math.max(1, Math.floor(Number(concurrency) || 1));
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= size || queue.length === 0) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(fn)
      .then((value) => { active--; resolve(value); next(); },
        (error) => { active--; reject(error); next(); });
  };
  return {
    size,
    get pending() { return queue.length; },
    get active() { return active; },
    run(fn) {
      return new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
    },
  };
}

export default {
  DEFAULT_LIMITS, RASTER_FORMATS, sniffImage, extensionOf, stemOf, safeRelativePath,
  isSafeFileName, resolveInsideRoot, hostOf, assertOutputName, createLimiter,
};
