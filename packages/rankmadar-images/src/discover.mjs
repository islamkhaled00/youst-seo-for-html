/**
 * Discovery: stored page records + the website's own files → the images that are really there.
 *
 * Two sources, in this order, and the order is the honest part:
 *
 *   1. `record.images` — what the record stores (written by a scan, see `server/images.mjs`). This is
 *      the durable source: it survives the build directory being replaced.
 *   2. the page's own HTML file under the website's registered `root` — parsed fresh when the record
 *      carries no `images` array. A record written before the field existed simply has `[]`, so it is
 *      re-read rather than reported as "no images".
 *
 * Nothing is guessed when neither exists: the page is reported as `source: 'none'` with a reason,
 * and the audit says so. No URL is ever fetched — a remote `<img src>` is reported as `remote` and
 * its bytes stay unknown (that is the SSRF refusal, and byte sizes only ever come from local files).
 */
import fs from 'node:fs';
import path from 'node:path';
import { extractImages, firstSrcsetUrl } from './extract.mjs';
import { DEFAULT_LIMITS, extensionOf, hostOf, resolveInsideRoot, sniffImage } from './security.mjs';

const PROTOCOL = /^([a-z][a-z0-9+.-]*):/i;

/**
 * Where an `src` points, without touching the network.
 *
 * @returns {{ kind:'local'|'remote'|'data'|'invalid', rel?:string, host?:string, reason?:string, url?:string }}
 */
export function resolveImageSrc(src, { pageUrl = '/', baseUrl = '' } = {}) {
  const raw = String(src == null ? '' : src).trim();
  if (!raw) return { kind: 'invalid', reason: 'empty_src' };
  if (raw.length > 2048) return { kind: 'invalid', reason: 'src_too_long' };

  const protocol = PROTOCOL.exec(raw);
  if (protocol) {
    const scheme = protocol[1].toLowerCase();
    if (scheme === 'data') return { kind: 'data', reason: 'inline_data_uri' };
    if (scheme !== 'http' && scheme !== 'https') return { kind: 'invalid', reason: 'refused_scheme:' + scheme };
    const host = hostOf(raw);
    const baseHost = hostOf(baseUrl);
    const url = raw;
    if (!baseHost || host !== baseHost) return { kind: 'remote', host, reason: 'not_fetched', url };
    // Same-origin absolute URL: the pathname is a site-relative path.
    try {
      const parsed = new URL(raw);
      const rel = decodeURIComponent(parsed.pathname || '/');
      return { kind: 'local', rel: rel.replace(/^\/+/, ''), url };
    } catch {
      return { kind: 'invalid', reason: 'malformed_url' };
    }
  }

  if (raw.startsWith('//')) {
    const host = hostOf(raw);
    const baseHost = hostOf(baseUrl);
    if (baseHost && host === baseHost) {
      const rel = raw.slice(2 + host.length).split(/[?#]/)[0].replace(/^\/+/, '');
      return { kind: 'local', rel };
    }
    return { kind: 'remote', host, reason: 'not_fetched' };
  }

  const clean = raw.split('#')[0].split('?')[0];
  if (!clean) return { kind: 'invalid', reason: 'empty_src' };

  // Relative: resolve against the PAGE's directory, not the site root — `src="img/a.jpg"` on
  // `/blog/post/` means `/blog/post/img/a.jpg`.
  const pagePath = String(pageUrl || '/').split(/[?#]/)[0];
  const baseDir = pagePath.endsWith('/') ? pagePath : pagePath.replace(/[^/]*$/, '');
  const stack = clean.startsWith('/') ? [] : baseDir.split('/').filter(Boolean);
  let escaped = false;
  for (const segment of clean.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!stack.length) { escaped = true; break; }
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  if (escaped) return { kind: 'invalid', reason: 'traversal' };
  if (!stack.length) return { kind: 'invalid', reason: 'empty_src' };
  let rel;
  try { rel = decodeURIComponent(stack.join('/')); }
  catch { return { kind: 'invalid', reason: 'bad_encoding' }; }
  return { kind: 'local', rel };
}

/** Candidate files for a page URL, most specific first: `/about/` → `about/index.html`, `about.html`. */
export function pageFileCandidates(url) {
  const clean = String(url || '/').split(/[?#]/)[0];
  const rel = clean.replace(/^\/+/, '').replace(/\/+$/, '');
  const dir = rel ? rel + '/' : '';
  const out = [];
  if (/\.html?$/i.test(rel)) {
    out.push(rel);
  } else {
    out.push(dir + 'index.html', dir + 'index.htm');
    if (rel) out.push(rel + '.html', rel + '.htm');
  }
  return out;
}

/** Read a page's HTML from inside the website root, or say why not. */
export function readPageHtml(root, url, { limits = DEFAULT_LIMITS, fsImpl = fs } = {}) {
  for (const rel of pageFileCandidates(url)) {
    const resolved = resolveInsideRoot(root, rel, { mustExist: true });
    if (!resolved.ok) {
      if (resolved.code === 'ETRAVERSAL' || resolved.code === 'ESYMLINK') return { ok: false, code: resolved.code, reason: resolved.reason };
      continue;
    }
    try {
      const stat = fsImpl.statSync(resolved.abs);
      if (stat.size > limits.maxHtmlBytes) return { ok: false, code: 'EHTMLTOOBIG', reason: 'page file is larger than ' + limits.maxHtmlBytes + ' bytes' };
      return { ok: true, path: resolved.abs, rel: resolved.rel, html: fsImpl.readFileSync(resolved.abs, 'utf8') };
    } catch (error) {
      return { ok: false, code: 'EREAD', reason: error.message };
    }
  }
  return { ok: false, code: 'ENOFILE', reason: 'no HTML file for this URL inside the website root' };
}

/* ------------------------------------------------------------------ dimensions ---- */

/** PNG: width and height are the first two big-endian ints of IHDR (bytes 16..24). */
function pngSize(buffer) {
  if (buffer.length < 24) return null;
  if (buffer.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** GIF: the logical screen descriptor holds both sizes as little-endian uint16. */
function gifSize(buffer) {
  if (buffer.length < 10) return null;
  return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
}

/** JPEG: walk the segment chain to the first Start-Of-Frame marker. */
function jpegSize(buffer) {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
    offset += 2 + length;
  }
  return null;
}

/**
 * Dimensions straight from the file header, with no decoder. Works for PNG, JPEG and GIF; WebP/AVIF
 * report null here and get their numbers from the optimiser's metadata call when sharp is present.
 */
export function readDimensions(buffer, format) {
  try {
    if (format === 'png') return pngSize(buffer);
    if (format === 'jpeg') return jpegSize(buffer);
    if (format === 'gif') return gifSize(buffer);
  } catch { /* a truncated header is a null, not a crash */ }
  return null;
}

/* ------------------------------------------------------------------ file probe ---- */

/**
 * One image file inside the root: size, declared type (from the signature) and intrinsic size.
 * A missing file is a finding (`ENOENT`) — it is how a broken `<img src>` is detected.
 */
export function probeImageFile(root, rel, { limits = DEFAULT_LIMITS, fsImpl = fs } = {}) {
  const resolved = resolveInsideRoot(root, rel, { mustExist: true });
  if (!resolved.ok) return { ok: false, code: resolved.code, rel, reason: resolved.reason };
  let stat;
  try { stat = fsImpl.statSync(resolved.abs); }
  catch (error) { return { ok: false, code: 'ENOENT', rel, reason: error.message }; }
  if (!stat.isFile()) return { ok: false, code: 'ENOTFILE', rel, reason: 'not a regular file' };
  if (stat.size === 0) return { ok: false, code: 'EEMPTY', rel, reason: 'zero-byte file' };

  const head = Buffer.alloc(Math.min(stat.size, 64 * 1024));
  let fd;
  try {
    fd = fsImpl.openSync(resolved.abs, 'r');
    fsImpl.readSync(fd, head, 0, head.length, 0);
  } catch (error) {
    return { ok: false, code: 'EREAD', rel, reason: error.message };
  } finally {
    if (fd !== undefined) try { fsImpl.closeSync(fd); } catch { /* ignore */ }
  }

  const type = sniffImage(head);
  if (!type.ok) return { ok: false, code: type.code, rel, reason: type.reason, bytes: stat.size };
  if (type.format === 'svg') {
    return { ok: true, rel, abs: resolved.abs, bytes: stat.size, format: 'svg', mime: 'image/svg+xml', width: null, height: null, vector: true };
  }
  const dims = readDimensions(head, type.format);
  return {
    ok: true, rel, abs: resolved.abs, bytes: stat.size,
    format: type.format, mime: type.mime,
    width: dims ? dims.width : null,
    height: dims ? dims.height : null,
    vector: false,
  };
}

/* -------------------------------------------------------------------- discovery ---- */

const MAX_REFS = 200;

/**
 * Every image the website really declares, one row per occurrence (page + src), with the other pages
 * that reference the same file attached.
 *
 * @param {{ pages: object[], root?: string, baseUrl?: string, limits?: object, fsImpl?: object }} input
 * @returns {{ occurrences: object[], pages: object[], totals: object, limitations: string[] }}
 */
export function discoverSiteImages({ pages = [], root = '', baseUrl = '', limits = DEFAULT_LIMITS, fsImpl = fs } = {}) {
  const occurrences = [];
  const pageRows = [];
  const fileCache = new Map();
  const limitations = [];
  const hasRoot = !!String(root || '').trim();
  if (!hasRoot) {
    limitations.push('no filesystem root is registered for this website, so byte sizes, intrinsic dimensions and broken references cannot be checked');
  }

  const probe = (rel) => {
    if (!hasRoot) return { ok: false, code: 'ENOROOT', reason: 'no website root registered', rel };
    if (fileCache.has(rel)) return fileCache.get(rel);
    const info = probeImageFile(root, rel, { limits, fsImpl });
    fileCache.set(rel, info);
    return info;
  };

  for (const page of pages) {
    const url = String(page.url || '/');
    const keyphrase = String(page.keyphrase || '');
    const recordImages = Array.isArray(page.images) ? page.images : null;
    let images = [];
    let source = 'record';
    let reason = null;

    if (recordImages && recordImages.length) {
      images = recordImages.map((one) => ({
        src: one && one.src ? String(one.src) : '',
        alt: one && one.alt !== undefined ? one.alt : null,
        title: (one && one.title) || null,
        width: one && one.width != null ? String(one.width) : null,
        height: one && one.height != null ? String(one.height) : null,
        role: (one && one.role) || 'img',
        decorative: !!(one && one.decorative),
        lazy: false,
      }));
    } else if (hasRoot) {
      const read = readPageHtml(root, url, { limits, fsImpl });
      if (read.ok) {
        const extracted = extractImages(read.html, { pageUrl: url });
        images = extracted.images;
        source = 'html';
      } else {
        source = 'none';
        reason = read.code + ': ' + (read.reason || '');
      }
    } else {
      source = 'none';
      reason = 'the record stores no images and no root is registered to read them from';
    }

    if (images.length > limits.maxImages) {
      images = images.slice(0, limits.maxImages);
      limitations.push('the page ' + url + ' declares more than ' + limits.maxImages + ' images; the rest were not read');
    }

    const pageOccurrences = [];
    for (const image of images) {
      if (!image.src) continue;
      const resolution = resolveImageSrc(image.src, { pageUrl: url, baseUrl });
      let file = null;
      if (resolution.kind === 'local') {
        const info = probe(resolution.rel);
        file = info.ok ? info : null;
      }
      const occurrence = {
        key: String(page.id || url) + '|' + occurrences.length,
        pageId: page.id || null,
        pageUrl: url,
        pageTitle: page.title || null,
        keyphrase,
        src: image.src,
        alt: image.alt === undefined ? null : image.alt,
        title: image.title || null,
        widthAttr: image.width != null ? String(image.width) : null,
        heightAttr: image.height != null ? String(image.height) : null,
        role: image.role || 'img',
        decorative: image.decorative === true,
        lazy: image.lazy === true,
        resolution,
        file: file ? { rel: file.rel, bytes: file.bytes, format: file.format, mime: file.mime, width: file.width, height: file.height, vector: !!file.vector } : null,
        missingFile: resolution.kind === 'local' && !file,
        references: [],
      };
      pageOccurrences.push(occurrence);
      occurrences.push(occurrence);
    }

    pageRows.push({
      pageId: page.id || null,
      url,
      title: page.title || null,
      source,
      reason,
      images: pageOccurrences.length,
    });
  }

  // Cross-page references: keyed by the site-relative path so the same file declared twice with
  // different URL spellings (`/a.jpg` and `a.jpg`) is still one shared asset.
  const byFile = new Map();
  for (const occurrence of occurrences) {
    if (occurrence.resolution.kind !== 'local') continue;
    const rel = occurrence.resolution.rel;
    if (!byFile.has(rel)) byFile.set(rel, []);
    byFile.get(rel).push(occurrence);
  }
  for (const [rel, list] of byFile) {
    const pagesOnFile = [...new Set(list.map((o) => o.pageUrl))];
    for (const occurrence of list) {
      occurrence.references = pagesOnFile
        .filter((url) => url !== occurrence.pageUrl)
        .slice(0, MAX_REFS)
        .map((url) => {
          const page = pageRows.find((p) => p.url === url);
          return { pageId: page ? page.pageId : null, url };
        });
      occurrence.fileRel = rel;
    }
  }

  const uniqueFiles = new Map();
  for (const occurrence of occurrences) {
    if (occurrence.file) uniqueFiles.set(occurrence.file.rel, occurrence.file);
  }
  const bytes = [...uniqueFiles.values()].reduce((sum, file) => sum + (file.bytes || 0), 0);
  const pageCount = pageRows.length;
  const pagesWithImages = pageRows.filter((p) => p.images > 0).length;

  return {
    occurrences,
    pages: pageRows,
    totals: {
      pages: pageCount,
      pagesWithImages,
      pagesWithoutImages: pageCount - pagesWithImages,
      images: occurrences.length,
      uniqueFiles: uniqueFiles.size,
      bytes,
      imagesWithFile: occurrences.filter((o) => !!o.file).length,
      imagesWithoutFile: occurrences.filter((o) => !o.file).length,
      decorative: occurrences.filter((o) => o.decorative).length,
      missingAlt: occurrences.filter((o) => o.alt === null).length,
      emptyAlt: occurrences.filter((o) => o.alt === '').length,
      remote: occurrences.filter((o) => o.resolution.kind === 'remote').length,
    },
    sources: {
      record: pageRows.filter((p) => p.source === 'record').length,
      html: pageRows.filter((p) => p.source === 'html').length,
      none: pageRows.filter((p) => p.source === 'none').length,
    },
    limitations,
  };
}

/** `srcset` helps pick the widest candidate for the optimiser, when a page carries one. */
export function widestCandidate(image) {
  return firstSrcsetUrl(image && image.srcset) || null;
}

export const __test = { pngSize, jpegSize, gifSize, extensionOf };

export default { resolveImageSrc, pageFileCandidates, readPageHtml, probeImageFile, readDimensions, discoverSiteImages };
