#!/usr/bin/env node
/**
 * Real file permissions for credential files on Windows (and an honest fallback elsewhere).
 *
 * Why this exists: `chmod 600` is a no-op on NTFS. Node's `fs.chmod` maps it to the readonly
 * attribute at best, so the demonstration's `ADMIN-CREDENTIALS.txt` and `cookies.txt` stayed
 * `-rw-r--r--` — readable by `BUILTIN\Users` and `NT AUTHORITY\Authenticated Users`, i.e. by every
 * other local account. On Windows the effective permission is the file's DACL, so this module sets
 * it with `icacls` and then *reads the DACL back* to decide whether it worked. Mode bits are never
 * consulted on Windows: they do not mean anything there.
 *
 *   node tools/security/win-acl.mjs --file E:/rankmadar-demo/ADMIN-CREDENTIALS.txt
 *   node tools/security/win-acl.mjs --verify --file E:/rankmadar-demo/ADMIN-CREDENTIALS.txt   # exit 0 = restricted
 *   node tools/security/win-acl.mjs --json --file …                                       # machine-readable
 *
 * As a module:
 *   import { secureFile, verifyFile } from './tools/security/win-acl.mjs';
 *
 * What "restricted" means (all three must hold):
 *   • no ACE is inherited — the parent directory can no longer hand out access;
 *   • the only principals are the current user (full control) and, unless disabled, SYSTEM and
 *     Administrators — accounts that can take ownership of any file anyway, so removing them would
 *     be theatre rather than security;
 *   • no Everyone / Users / Authenticated Users / INTERACTIVE / Guests ACE survives.
 *
 * Filesystems without ACLs (FAT32/exFAT, some network shares): `icacls` fails, and this module
 * reports `supported: false` with the reason instead of claiming a change it did not make. On
 * POSIX the real mechanism is the mode — `secureFile` applies 0600 there and says so.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Principals that must never be able to read a credential file. */
export const BROAD_PRINCIPALS = Object.freeze([
  'Everyone',
  'BUILTIN\\Users',
  'Users',
  'NT AUTHORITY\\Authenticated Users',
  'Authenticated Users',
  'NT AUTHORITY\\INTERACTIVE',
  'INTERACTIVE',
  'BUILTIN\\Guests',
  'Guests',
]);

/** Principals allowed to keep access besides the current user (they can always take ownership). */
export const DEFAULT_KEEP = Object.freeze(['NT AUTHORITY\\SYSTEM', 'BUILTIN\\Administrators']);

const IS_WINDOWS = process.platform === 'win32';

/** `DOMAIN\user` when the environment knows it, else the bare account name. */
export function currentUser() {
  const name = process.env.USERNAME || (os.userInfo && os.userInfo().username) || '';
  const domain = process.env.USERDOMAIN || '';
  return { name, domain, account: domain ? domain + '\\' + name : name };
}

/** Run icacls and return its output; never throws (a failure is a result, not a crash). */
function icacls(args) {
  try {
    const out = execFileSync('icacls', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    return { ok: true, out: String(out) };
  } catch (e) {
    const out = [e.stdout, e.stderr].filter(Boolean).map(String).join('\n');
    return { ok: false, out, error: e.message };
  }
}

/** The `Successfully processed 1 files` trailer, in any UI language, is never an ACE. */
const isTrailer = (line) => /processed|files|Failed|تمت|ملف/i.test(line) && !/\(/.test(line);

/**
 * Parse `icacls <file>` into `[{account, flags, rights, inherited}]`.
 * One ACE per line, `account:(flag)(right)…`; the first line carries the file name before its ACE.
 */
export function parseAcl(output, file = null) {
  const out = [];
  const raw = String(output || '').split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    if (!line || !line.includes('(')) continue;
    if (i === 0 || (!out.length && file)) {
      // Strip the echoed path, quoted or bare, so it cannot be mistaken for a principal name.
      const bare = String(file || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (bare) line = line.replace(new RegExp('^\\s*"?\\s*(?:' + bare + '|' + bare.replace(/\\\\/g, '\\\\\\\\') + ')\\s*"?\\s*', 'i'), '');
      while (line.startsWith(' ')) line = line.slice(1);
    }
    if (isTrailer(line)) continue;
    const re = /([^():]+?):((?:\([^)]*\))+)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const account = m[1].trim().replace(/^"+|"+$/g, '');
      const groups = (m[2].match(/\([^)]*\)/g) || []).map((g) => g.slice(1, -1).toUpperCase());
      if (!account) continue;
      out.push({
        account,
        flags: groups.filter((g) => ['I', 'OI', 'CI', 'IO', 'NP', 'X'].includes(g)),
        rights: groups.filter((g) => !['I', 'OI', 'CI', 'IO', 'NP', 'X'].includes(g)),
        inherited: groups.includes('I'),
        raw: m[0],
      });
    }
  }
  return out;
}

/**
 * The effective ACL of a credential file, and whether it restricts access to the current user.
 * @returns {{supported:boolean, ok:boolean, file:string, account:string, aces:Array, violations:Array, reason?:string}}
 */
export function verifyFile(file, { keep = DEFAULT_KEEP } = {}) {
  const abs = path.resolve(String(file));
  const me = currentUser();
  const base = { file: abs, account: me.account };
  if (!IS_WINDOWS) {
    let mode = null;
    try { mode = (fs.statSync(abs).mode & 0o777).toString(8); } catch { /* missing file: mode stays null */ }
    const supported = mode !== null;
    // On POSIX the mode IS the permission; 0600 (or stricter) is the equivalent guarantee.
    const ok = supported && (Number.parseInt(mode, 8) & 0o077) === 0;
    return Object.assign(base, { supported, ok, kind: 'posix-mode', mode: mode && '0' + mode, aces: [], violations: ok ? [] : [{ reason: 'group/world bits set', mode }], reason: supported ? undefined : 'file not found' });
  }
  const res = icacls([abs]);
  if (!res.ok) {
    const reason = /Access is denied|not found|The system cannot find/i.test(res.out)
      ? 'the ACL could not be read (missing file or permission)' : (res.error || 'icacls failed');
    return Object.assign(base, { supported: false, ok: false, kind: 'ntfs', aces: [], violations: [], reason });
  }
  const aces = parseAcl(res.out, abs);
  const allow = new Set([me.account.toLowerCase(), me.name.toLowerCase(), ...keep.map((k) => k.toLowerCase())]);
  const violations = [];
  for (const ace of aces) {
    const who = ace.account.toLowerCase();
    if (ace.inherited) violations.push({ reason: 'inherited', account: ace.account, raw: ace.raw });
    if (BROAD_PRINCIPALS.some((b) => b.toLowerCase() === who)) violations.push({ reason: 'broad-principal', account: ace.account, raw: ace.raw });
    else if (!allow.has(who)) violations.push({ reason: 'other-principal', account: ace.account, raw: ace.raw });
  }
  const users = new Set(aces.map((a) => a.account.toLowerCase()));
  if (!users.has(me.account.toLowerCase()) && !users.has(me.name.toLowerCase())) {
    violations.push({ reason: 'current-user-missing', account: me.account });
  }
  return Object.assign(base, { supported: true, ok: violations.length === 0 && aces.length > 0, kind: 'ntfs', aces, violations });
}

/**
 * Restrict a credential file to the current user. Idempotent, and it verifies itself.
 *
 * Order matters: the explicit grant is applied BEFORE inheritance is removed, because
 * `icacls /inheritance:r` on a file with no explicit ACEs leaves an empty DACL — a file nobody
 * (not even its owner, in the ordinary sense) can read.
 */
export function secureFile(file, { keep = DEFAULT_KEEP, quiet = true } = {}) {
  const abs = path.resolve(String(file));
  const me = currentUser();
  if (!IS_WINDOWS) {
    try { fs.chmodSync(abs, 0o600); } catch (e) { return { file: abs, supported: false, ok: false, reason: e.message }; }
    const check = verifyFile(abs, { keep });
    return Object.assign(check, { kind: 'posix-mode', applied: ['chmod 0600'], note: 'POSIX mode bits are the real mechanism here; NTFS ACLs do not apply' });
  }
  const applied = [];
  const steps = [
    ['grant', [abs, '/grant:r', me.account + ':(F)']],       // 1. never leave the DACL empty
    ['inheritance', [abs, '/inheritance:r']],                 // 2. stop inheriting from the folder
  ];
  for (const b of BROAD_PRINCIPALS) steps.push(['remove:' + b, [abs, '/remove:g', b]]);
  for (const [label, args] of steps) {
    const r = icacls(args);
    // `/remove:g` for a principal that is not on the DACL reports a failure; that is success here.
    if (r.ok || label.startsWith('remove:')) applied.push(label);
    else if (!quiet) console.warn('[win-acl] step failed:', label, r.out.trim());
  }
  const check = verifyFile(abs, { keep });
  return Object.assign(check, { applied });
}

/** Secure several files; `ok` is true only when every file verified. */
export function secureFiles(files, opts = {}) {
  const results = (files || []).map((f) => secureFile(f, opts));
  return { ok: results.every((r) => r.ok), results };
}

/* ---------------------------------------------------------------- CLI */

function usage() {
  console.error('usage: node tools/security/win-acl.mjs --file <path> [--file <path>…] [--verify] [--json]');
}

async function main(argv = process.argv.slice(2)) {
  const files = [];
  let verify = false, json = false, quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file') files.push(argv[++i]);
    else if (a.startsWith('--file=')) files.push(a.slice(7));
    else if (a === '--verify') verify = true;
    else if (a === '--json') json = true;
    else if (a === '--quiet') quiet = true;
    else if (a === '--help' || a === '-h') { usage(); return 0; }
    else { console.error('unknown argument: ' + a); usage(); return 2; }
  }
  if (!files.length) { usage(); return 2; }
  const results = files.map((f) => (verify ? verifyFile(f) : secureFile(f, { quiet })));
  if (json) {
    console.log(JSON.stringify(files.length === 1 ? results[0] : { ok: results.every((r) => r.ok), results }, null, 2));
  } else {
    for (const r of results) {
      const state = !r.supported ? 'UNSUPPORTED' : r.ok ? 'RESTRICTED' : 'NOT RESTRICTED';
      console.log(state + ' · ' + r.file + (r.account ? ' · ' + r.account : ''));
      if (r.note) console.log('  note: ' + r.note);
      if (r.reason) console.log('  reason: ' + r.reason);
      for (const ace of r.aces || []) console.log('  ace: ' + ace.account + ' :: ' + ace.rights.join(',') + (ace.inherited ? ' (inherited)' : ''));
      for (const v of r.violations || []) console.log('  violation: ' + v.reason + (v.account ? ' · ' + v.account : ''));
    }
  }
  const allOk = results.every((r) => r.ok);
  return allOk ? 0 : 1;
}

const direct = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (direct) {
  const code = await main();
  process.exit(code);
}

export default { secureFile, secureFiles, verifyFile, parseAcl, currentUser, BROAD_PRINCIPALS, DEFAULT_KEEP };
