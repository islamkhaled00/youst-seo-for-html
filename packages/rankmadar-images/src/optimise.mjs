/**
 * Local optimisation — re-encode, convert and resize a file that is ALREADY on this server.
 *
 * sharp is an optional dependency. When it is absent nothing here pretends: `capability()` reports
 * `installed: false`, every plan is refused with `ESHARP_MISSING`, and the product ships
 * recommendations instead of numbers. The numbers that appear in a plan are measured from the real
 * bytes (encode the buffer, compare `Buffer.length`), never estimated.
 *
 * Safety rules, all of them refusals rather than warnings:
 *
 *   • the source must resolve INSIDE the registered website root (no `..`, no absolute path, no
 *     symlink escape) and must be a raster image by SIGNATURE;
 *   • input bytes and decoded pixels are capped before anything is decoded;
 *   • a plan whose output is not SMALLER than the input is refused (`ENOGAIN`) — an "optimisation"
 *     that grows a file is not one;
 *   • overwriting a different existing file needs `overwrite: true`;
 *   • touching a file that another page references needs `confirmShared: true`;
 *   • applying needs `confirm: true`, writes atomically (temp file + rename in the same directory)
 *     and keeps a verified backup first; `restoreBackup` puts the original bytes back.
 *
 * A format conversion writes a NEW file and never edits the HTML that references the old one: this
 * module has no HTML writer, so the result says `htmlUpdateRequired: true` instead of implying a
 * change nobody made.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_LIMITS, RASTER_FORMATS, assertOutputName, extensionOf, isSafeFileName, resolveInsideRoot, sniffImage } from './security.mjs';
import { readDimensions } from './discover.mjs';

export const OUTPUT_FORMATS = Object.freeze(['webp', 'avif', 'jpeg', 'png']);
export const DEFAULT_QUALITY = Object.freeze({ webp: 80, avif: 55, jpeg: 82, png: 82 });
export const MAX_WIDTH_CEILING = 8192;

let sharpCache = null;

/** The optimiser's one dependency, loaded once and reported honestly when it is missing. */
export async function loadSharp() {
  if (sharpCache) return sharpCache;
  try {
    const mod = await import('sharp');
    const sharp = mod.default || mod;
    sharpCache = { ok: true, sharp, version: (sharp.versions && sharp.versions.sharp) || null, vips: (sharp.versions && sharp.versions.vips) || null };
  } catch (error) {
    sharpCache = { ok: false, code: 'ESHARP_MISSING', error: error.message };
  }
  return sharpCache;
}

/** What this build can actually do — the UI renders this instead of assuming. */
export async function capability() {
  const loaded = await loadSharp();
  if (!loaded.ok) {
    return {
      sharp: { installed: false, version: null, vips: null },
      formats: [],
      canOptimise: false,
      reason: 'sharp is not installed (' + loaded.error + ')',
      recommendations: [
        're-encode JPEG at quality 78–82 and strip metadata',
        'serve WebP or AVIF with a <picture> fallback',
        'resize to the largest size the layout actually renders',
        'upload images at 2× the rendered width at most',
      ],
    };
  }
  return {
    sharp: { installed: true, version: loaded.version, vips: loaded.vips },
    formats: OUTPUT_FORMATS.slice(),
    canOptimise: true,
    reason: null,
    recommendations: [],
  };
}

const refuse = (code, message, detail) => ({ ok: false, state: 'refused', refused: { code, message, detail: detail || null } });

function clampQuality(value, format) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_QUALITY[format] || 80;
  return Math.min(100, Math.max(1, Math.round(n)));
}

function clampWidth(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(MAX_WIDTH_CEILING, Math.max(16, Math.round(n)));
}

function percent(before, after) {
  if (!before) return null;
  return Math.round(((before - after) / before) * 1000) / 10;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Plan one optimisation. Reads the source, encodes the output, measures both.
 *
 * @param {{ root:string, src:string, format?:string, quality?:number, maxWidth?:number,
 *           limits?:object, references?:{pages?:object[], otherPages?:object[]} }} request
 * @returns {Promise<{ ok:true, state:'ok', plan:object, encoded:Buffer } | { ok:false, state:'refused'|'unavailable', refused:object }>}
 */
export async function planOptimisation({ root, src, format = 'webp', quality, maxWidth = null, limits = DEFAULT_LIMITS, references = null } = {}) {
  const loaded = await loadSharp();
  if (!loaded.ok) return { ok: false, state: 'unavailable', refused: { code: 'ESHARP_MISSING', message: 'sharp is not installed, so nothing can be re-encoded on this server', detail: loaded.error } };

  const target = String(format || 'webp').toLowerCase();
  if (!OUTPUT_FORMATS.includes(target)) return refuse('EFORMAT', 'unsupported output format: ' + JSON.stringify(format), { allowed: OUTPUT_FORMATS });

  const resolved = resolveInsideRoot(root, src, { mustExist: true });
  if (!resolved.ok) return refuse(resolved.code, resolved.reason, { src });

  let stat;
  try { stat = fs.statSync(resolved.abs); } catch (error) { return refuse('ENOENT', 'the file cannot be read', { src, detail: error.message }); }
  if (!stat.isFile()) return refuse('ENOTFILE', 'not a regular file', { src });
  if (stat.size === 0) return refuse('EEMPTY', 'zero-byte file', { src });
  if (stat.size > limits.maxBytes) return refuse('ETOOLARGE', 'the file is larger than the ' + limits.maxBytes + '-byte limit', { bytes: stat.size, limit: limits.maxBytes });

  let buffer;
  try { buffer = fs.readFileSync(resolved.abs); } catch (error) { return refuse('EREAD', 'the file cannot be read', { src, detail: error.message }); }

  const type = sniffImage(buffer);
  if (!type.ok) return refuse(type.code, type.reason, { src, bytes: buffer.length });
  if (type.format === 'svg') return refuse('ESVGRECODE', 'an SVG is a document, not a bitmap; it is never re-encoded automatically', { src });
  if (!RASTER_FORMATS.includes(type.format)) return refuse('EFORMAT', 'this file type is not optimised', { format: type.format, src });

  const headerDims = readDimensions(buffer, type.format);
  if (headerDims && headerDims.width * headerDims.height > (limits.maxPixels || DEFAULT_LIMITS.maxPixels)) {
    return refuse('EPIXELS', 'the image decodes to more pixels than this server will handle',
      { pixels: headerDims.width * headerDims.height, limit: limits.maxPixels || DEFAULT_LIMITS.maxPixels });
  }

  const sharp = loaded.sharp;
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: limits.maxPixels || DEFAULT_LIMITS.maxPixels, failOn: 'none' }).metadata();
  } catch (error) {
    return refuse('EDECODE', 'the image header could not be read', { src, detail: error.message });
  }
  const width = meta.width || (headerDims && headerDims.width) || null;
  const height = meta.height || (headerDims && headerDims.height) || null;
  if (width && height && width * height > (limits.maxPixels || DEFAULT_LIMITS.maxPixels)) {
    return refuse('EPIXELS', 'the image decodes to more pixels than this server will handle',
      { pixels: width * height, limit: limits.maxPixels || DEFAULT_LIMITS.maxPixels });
  }

  const widthLimit = clampWidth(maxWidth);
  let pipeline = sharp(buffer, { limitInputPixels: limits.maxPixels || DEFAULT_LIMITS.maxPixels, failOn: 'none' });
  let resizedTo = null;
  if (widthLimit && width && width > widthLimit) {
    resizedTo = widthLimit;
    pipeline = pipeline.resize({ width: widthLimit, withoutEnlargement: true });
  }

  const q = clampQuality(quality, target);
  if (target === 'webp') pipeline = pipeline.webp({ quality: q, effort: 4 });
  else if (target === 'avif') pipeline = pipeline.avif({ quality: q, effort: 4 });
  else if (target === 'jpeg') pipeline = pipeline.jpeg({ quality: q, mozjpeg: true });
  else pipeline = pipeline.png({ compressionLevel: 9, quality: q, palette: false });

  let encoded;
  try { encoded = await pipeline.toBuffer(); }
  catch (error) { return refuse('EENCODE', 'the image could not be encoded', { src, target, detail: error.message }); }

  const beforeBytes = buffer.length;
  const afterBytes = encoded.length;
  const targetRel = target === type.format ? resolved.rel : resolved.rel.replace(/\.[^./]+$/, '') + '.' + (target === 'jpeg' ? 'jpg' : target);
  const targetAbs = path.resolve(path.dirname(resolved.abs), path.basename(targetRel));
  const samePath = targetRel === resolved.rel;
  const targetExists = !samePath && fs.existsSync(targetAbs);

  let outputNameOk = true;
  try { assertOutputName(targetAbs); } catch { outputNameOk = false; }

  const shared = references && Array.isArray(references.otherPages) ? references.otherPages : [];

  const plan = {
    src: resolved.rel,
    target: targetRel,
    samePath,
    targetExists,
    format: { from: type.format, to: target },
    quality: q,
    width: { from: width, to: resizedTo || width },
    height: { from: height, to: resizedTo && width ? Math.round(height * (resizedTo / width)) : height },
    beforeBytes,
    afterBytes,
    savedBytes: beforeBytes - afterBytes,
    savedPercent: percent(beforeBytes, afterBytes),
    smaller: afterBytes < beforeBytes,
    gain: afterBytes < beforeBytes,
    sha256: { before: sha256(buffer), after: sha256(encoded) },
    htmlUpdateRequired: !samePath,
    references: { otherPages: shared.slice(0, 20) },
    outputNameOk,
    limits: { maxBytes: limits.maxBytes, maxPixels: limits.maxPixels || DEFAULT_LIMITS.maxPixels },
  };
  return { ok: true, state: 'ok', plan, encoded };
}

function writeAtomic(abs, buffer) {
  const dir = path.dirname(abs);
  const temp = path.join(dir, '.' + path.basename(abs) + '.tmp-' + crypto.randomBytes(6).toString('hex'));
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeSync(fd, buffer, 0, buffer.length, 0);
    fs.fsyncSync(fd);
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
  try {
    fs.renameSync(temp, abs);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* ignore */ }
    throw error;
  }
}

function backupDirFor(backupDir, id) {
  return path.join(backupDir, id);
}

function newBackupId() {
  return new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(4).toString('hex');
}

/**
 * Apply a plan: verify, back up, write atomically, verify what was written.
 *
 * @param {{ root:string, backupDir:string, request:object, confirm?:boolean,
 *           confirmShared?:boolean, overwrite?:boolean, references?:object }} input
 */
export async function applyOptimisation({ root, backupDir, request = {}, confirm = false, confirmShared = false, overwrite = false, references = null } = {}) {
  if (!confirm) {
    return refuse('ECONFIRM', 'applying an optimisation requires confirm: true', {
      note: 'the preview endpoint returns the same numbers without writing anything',
    });
  }
  if (!String(backupDir || '').trim()) return refuse('ENOBACKUP', 'no backup directory is configured, so the original could not be restored');

  const planned = await planOptimisation({ ...request, root, references });
  if (!planned.ok) return planned;
  const { plan, encoded } = planned;

  if (!plan.outputNameOk) return refuse('ENAME', 'the output file name is not safe to write', { target: plan.target });
  if (!plan.smaller) {
    return refuse('ENOGAIN', 'the re-encoded file would not be smaller, so nothing was written', {
      beforeBytes: plan.beforeBytes, afterBytes: plan.afterBytes, format: plan.format,
    });
  }
  const shared = plan.references.otherPages || [];
  if (shared.length && !confirmShared) {
    return refuse('ESHARED', 'this file is referenced by ' + shared.length + ' other page(s); pass confirmShared: true to change it anyway', {
      otherPages: shared,
    });
  }
  if (plan.targetExists && !overwrite) {
    return refuse('ETARGETEXISTS', 'a different file already exists at ' + plan.target + '; pass overwrite: true to replace it', { target: plan.target });
  }

  const resolved = resolveInsideRoot(root, plan.src, { mustExist: true });
  if (!resolved.ok) return refuse(resolved.code, resolved.reason, { src: plan.src });
  const targetAbs = plan.samePath ? resolved.abs : path.resolve(path.dirname(resolved.abs), path.basename(plan.target));
  if (!isSafeFileName(path.basename(targetAbs))) return refuse('ENAME', 'unsafe output name', { target: plan.target });

  /* ---- backup first: a verified copy of the original bytes, then the manifest ---- */
  let id;
  let original;
  try {
    original = fs.readFileSync(resolved.abs);
  } catch (error) {
    return refuse('EREAD', 'the original could not be re-read for the backup', { detail: error.message });
  }
  if (sha256(original) !== plan.sha256.before) {
    return refuse('ECONFLICT', 'the file changed between the plan and the apply; nothing was written', { src: plan.src });
  }
  try {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    id = newBackupId();
    const dir = backupDirFor(backupDir, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, 'original.bin'), original, { mode: 0o600 });
    const manifest = {
      id,
      createdAt: new Date().toISOString(),
      root: path.resolve(root),
      src: plan.src,
      target: plan.target,
      samePath: plan.samePath,
      beforeBytes: plan.beforeBytes,
      afterBytes: plan.afterBytes,
      sha256: plan.sha256.before,
      format: plan.format,
    };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
  } catch (error) {
    return refuse('EBACKUP', 'the backup could not be written, so the file was left untouched', { detail: error.message });
  }

  try {
    writeAtomic(targetAbs, encoded);
  } catch (error) {
    return refuse('EWRITE', 'the optimised file could not be written', { target: plan.target, detail: error.message });
  }

  let written;
  try { written = fs.readFileSync(targetAbs); } catch (error) {
    return refuse('EVERIFY', 'the written file cannot be read back', { detail: error.message });
  }
  if (written.length !== plan.afterBytes || sha256(written) !== plan.sha256.after) {
    // Put the original back: a half-written asset is worse than the one we started with.
    try { writeAtomic(resolved.abs, original); } catch { /* the backup still exists */ }
    return refuse('EVERIFY', 'the written bytes do not match the planned bytes; the original was restored', { target: plan.target });
  }

  return {
    ok: true,
    state: 'ok',
    applied: {
      src: plan.src,
      target: plan.target,
      samePath: plan.samePath,
      format: plan.format,
      quality: plan.quality,
      width: plan.width,
      beforeBytes: plan.beforeBytes,
      afterBytes: plan.afterBytes,
      savedBytes: plan.savedBytes,
      savedPercent: plan.savedPercent,
      backupId: id,
      htmlUpdateRequired: plan.htmlUpdateRequired,
      note: plan.htmlUpdateRequired
        ? 'the optimised file is a NEW file; the HTML still references the old src — update the markup to use it'
        : 'the original file was replaced; the backup can restore it',
    },
  };
}

/** Verify + restore one backup. The manifest's path is re-resolved inside the root, never trusted. */
export function restoreBackup({ backupDir, id, root } = {}) {
  if (!String(backupDir || '').trim()) return refuse('ENOBACKUP', 'no backup directory is configured');
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(String(id || ''))) return refuse('EID', 'invalid backup id', { id });
  const dir = backupDirFor(backupDir, String(id));
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  } catch (error) {
    return refuse('ENOBACKUP', 'no backup with that id', { id, detail: error.message });
  }
  const original = (() => {
    try { return fs.readFileSync(path.join(dir, 'original.bin')); } catch { return null; }
  })();
  if (!original) return refuse('ENOBACKUP', 'the backup payload is missing', { id });
  if (sha256(original) !== manifest.sha256) return refuse('EBACKUPCORRUPT', 'the backup does not match its own checksum', { id });

  if (root && path.resolve(String(root)) !== path.resolve(String(manifest.root || ''))) {
    return refuse('EROOTCHANGED', 'the website root changed since this backup was taken, so the file is not restored automatically', {
      backupRoot: manifest.root, currentRoot: path.resolve(String(root)),
    });
  }
  if (!root) return refuse('ENOROOT', 'a website root is required to restore safely');

  const target = resolveInsideRoot(String(root), manifest.src, { mustExist: false });
  if (!target.ok) return refuse(target.code, target.reason, { src: manifest.src });
  try {
    writeAtomic(target.abs, original);
  } catch (error) {
    return refuse('EWRITE', 'the original could not be written back', { detail: error.message });
  }
  const after = fs.readFileSync(target.abs);
  if (sha256(after) !== manifest.sha256) return refuse('EVERIFY', 'the restored bytes do not match the backup', { id });

  try {
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(Object.assign({}, manifest, { restoredAt: new Date().toISOString() }), null, 2) + '\n', { mode: 0o600 });
  } catch { /* the restore itself already succeeded */ }

  return { ok: true, state: 'ok', restored: { id, src: manifest.src, bytes: after.length, sha256: manifest.sha256, restoredAt: new Date().toISOString() } };
}

/** The backups this server holds, newest first — what the UI offers to restore. */
export function listBackups({ backupDir, limit = 50 } = {}) {
  if (!String(backupDir || '').trim()) return [];
  let names;
  try { names = fs.readdirSync(backupDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); }
  catch { return []; }
  const rows = [];
  for (const name of names.slice(-500)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, name, 'manifest.json'), 'utf8'));
      rows.push({
        id: manifest.id, createdAt: manifest.createdAt, src: manifest.src, target: manifest.target,
        beforeBytes: manifest.beforeBytes, afterBytes: manifest.afterBytes,
        format: manifest.format, restoredAt: manifest.restoredAt || null,
      });
    } catch { /* a half-written backup is not a backup */ }
  }
  rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return rows.slice(0, limit);
}

export const __test = { writeAtomic, percent, clampQuality, clampWidth, extensionOf };

export default { capability, loadSharp, planOptimisation, applyOptimisation, restoreBackup, listBackups, OUTPUT_FORMATS, DEFAULT_QUALITY };
