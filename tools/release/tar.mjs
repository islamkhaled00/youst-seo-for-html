/**
 * A dependency-free reader for the tarballs `npm pack` produces.
 *
 * The release verifier must not take npm's word for what a tarball contains: the whole point is to
 * look inside the artifact a customer downloads. This module decodes the gzip stream and walks the
 * ustar headers directly, so "the WASM artifact is in the package" is answered by bytes on disk.
 *
 * Supported: ustar/gnu headers, the prefix field, pax extended headers ('x'/'g'), GNU long name
 * ('L') and long link ('K'). Anything else is reported as an unknown entry type instead of being
 * guessed at.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const BLOCK = 512;

const cstr = (buf, start, len) => {
  const slice = buf.subarray(start, start + len);
  const end = slice.indexOf(0);
  return slice.subarray(0, end < 0 ? slice.length : end).toString('utf8');
};

/** Octal field, tolerating trailing spaces/NULs and the GNU base-256 encoding for big values. */
function num(buf, start, len) {
  const first = buf[start];
  if (first & 0x80) {
    let v = first & 0x7f;
    for (let i = 1; i < len; i++) v = v * 256 + buf[start + i];
    return v;
  }
  const text = cstr(buf, start, len).trim();
  return text ? parseInt(text, 8) : 0;
}

function parsePax(data) {
  const out = {};
  const text = data.toString('utf8');
  let i = 0;
  while (i < text.length) {
    const space = text.indexOf(' ', i);
    if (space < 0) break;
    const length = Number(text.slice(i, space));
    if (!Number.isFinite(length) || length <= 0) break;
    const record = text.slice(space + 1, i + length - 1); // trailing \n removed
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += length;
  }
  return out;
}

/**
 * Read a tarball. Returns `{ entries, read(path) }`, where an entry is
 * `{ path, size, type, mode }` and `type` is 'file' | 'dir' | 'symlink' | 'other'.
 */
export function readTarball(file) {
  const raw = fs.readFileSync(file);
  const buf = (raw[0] === 0x1f && raw[1] === 0x8b) ? zlib.gunzipSync(raw) : raw;
  const entries = [];
  const offsets = new Map();
  let pos = 0;
  let longName = null;
  let pax = null;

  while (pos + BLOCK <= buf.length) {
    const header = buf.subarray(pos, pos + BLOCK);
    if (header.every((b) => b === 0)) break; // end-of-archive marker
    const size = num(header, 124, 12);
    const typeflag = String.fromCharCode(header[156] || 0x30);
    const prefix = cstr(header, 345, 155);
    let name = cstr(header, 0, 100);
    const dataStart = pos + BLOCK;
    const dataEnd = dataStart + size;
    const data = buf.subarray(dataStart, Math.min(dataEnd, buf.length));

    // Metadata records describe the NEXT entry; they are not entries themselves.
    if (typeflag === 'x' || typeflag === 'g') { pax = parsePax(data); pos = dataStart + Math.ceil(size / BLOCK) * BLOCK; continue; }
    if (typeflag === 'L') { longName = cstr(data, 0, data.length); pos = dataStart + Math.ceil(size / BLOCK) * BLOCK; continue; }
    if (typeflag === 'K') { pos = dataStart + Math.ceil(size / BLOCK) * BLOCK; continue; }

    if (longName) name = longName;
    if (pax && pax.path) name = pax.path;
    if (prefix && !name.startsWith(prefix + '/')) name = prefix + '/' + name;

    const type = typeflag === '5' ? 'dir'
      : (typeflag === '2') ? 'symlink'
        : (typeflag === '0' || typeflag === '\0') ? 'file'
          : 'other';

    entries.push({ path: name, size, type, mode: num(header, 100, 8) });
    offsets.set(name, { start: dataStart, size });
    longName = null;
    pax = null;
    pos = dataStart + Math.ceil(size / BLOCK) * BLOCK;
  }

  return {
    file,
    bytes: raw.length,
    entries,
    /** Raw bytes of one entry, or null when it is absent (or not a regular file). */
    read(name) {
      const at = offsets.get(name);
      if (!at) return null;
      return buf.subarray(at.start, at.start + at.size);
    },
  };
}

export default { readTarball };
