/**
 * Storage paths that survive the rename.
 *
 * The rule everywhere: READ the old name if the new one is absent, WRITE the new one.
 * `storageFile` does exactly that and reports which path it chose, so callers can log it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { STORE_JSON, STORE_JSON_LEGACY, STORE_SQLITE, STORE_SQLITE_LEGACY, IDENTITY_JSON, IDENTITY_JSON_LEGACY, DATA_DIR, DATA_DIR_LEGACY, INSTALL_DIR, INSTALL_DIR_LEGACY } from './consts.mjs';

export function legacyFilePresent(dir, legacyName) {
  try {
    return fs.existsSync(path.join(dir, legacyName));
  } catch {
    return false;
  }
}

/**
 * Resolve one storage file inside `dir`.
 * Returns { file, legacy } — `legacy` is true when the old file is the one that exists.
 */
export function storageFile(dir, kind = 'store-json') {
  const map = {
    'store-json': [STORE_JSON, STORE_JSON_LEGACY],
    'store-sqlite': [STORE_SQLITE, STORE_SQLITE_LEGACY],
    identity: [IDENTITY_JSON, IDENTITY_JSON_LEGACY],
  };
  const pair = map[kind];
  if (!pair) throw new Error('unknown storage kind: ' + kind);
  const [canonical, legacy] = pair;
  const canonicalPath = path.join(dir, canonical);
  const legacyPath = path.join(dir, legacy);
  if (fs.existsSync(canonicalPath)) return { file: canonicalPath, legacy: false };
  if (fs.existsSync(legacyPath)) return { file: legacyPath, legacy: true };
  return { file: canonicalPath, legacy: false };
}

/** The data directory: adopt an existing legacy directory rather than starting empty. */
export function dataDirFor(base = '.') {
  const canonical = path.join(base, DATA_DIR);
  const legacy = path.join(base, DATA_DIR_LEGACY);
  if (fs.existsSync(canonical)) return { dir: canonical, legacy: false };
  if (fs.existsSync(legacy)) return { dir: legacy, legacy: true };
  return { dir: canonical, legacy: false };
}

/** The installer manifest directory inside an installed site. */
export function installDirFor(root) {
  const canonical = path.join(root, INSTALL_DIR);
  const legacy = path.join(root, INSTALL_DIR_LEGACY);
  if (fs.existsSync(canonical)) return { dir: canonical, legacy: false };
  if (fs.existsSync(legacy)) return { dir: legacy, legacy: true };
  return { dir: canonical, legacy: false };
}
