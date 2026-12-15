#!/usr/bin/env node
/**
 * Secret scan over the **tracked** tree (`git ls-files`), stdlib only.
 *
 * CI runs gitleaks for this, but gitleaks is a downloaded binary and its finding format is not
 * assertable from a Node test. This scanner answers the narrower question the acceptance suite asks:
 * does the repository, as committed, contain a private key, a live-looking provider token, or a
 * `.env` file with values? It is a gate, not a replacement for a full-history scanner — it looks at
 * the working tree of tracked files, so history already pushed to a remote is out of its reach
 * (that is what `gitleaks detect` and secret rotation are for).
 *
 * Detection is deliberately narrow so it produces zero noise on a tree that merely *mentions*
 * `ghp_` in documentation: every token pattern requires enough following characters to be a real
 * credential.
 *
 * Usage
 *   node scripts/secret-scan.mjs              # human output, exit 1 on findings
 *   node scripts/secret-scan.mjs --json       # machine-readable, for the test
 *   node scripts/secret-scan.mjs --quiet      # only the summary line
 *   node scripts/secret-scan.mjs --root <dir> # scan another checkout (defaults to this repo)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(here, '..');

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const rootDir = path.resolve(opt('--root', defaultRoot));
const asJson = flag('--json');
const quiet = flag('--quiet');

/* ------------------------------------------------------------------- rules ---- */
// id is stable (it appears in allow-list entries); pattern must require credential-shaped input.
const RULES = [
  {
    id: 'private-key-block',
    why: 'a PEM/PGP private key block is never legitimate in a repository',
    // Any "-----BEGIN <X> PRIVATE KEY-----" header. The end marker is not required: a truncated key
    // leaks exactly as much as a whole one.
    re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/,
  },
  {
    id: 'github-token',
    why: 'GitHub app/user/refresh token',
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/,
  },
  {
    id: 'provider-api-key',
    why: 'OpenAI/Anthropic-style API key',
    re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,}\b/,
  },
  {
    id: 'aws-access-key-id',
    why: 'AWS access key id (the secret half is always next to it)',
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    id: 'slack-token',
    why: 'Slack bot/user token',
    re: /\bxox[abpsr]-[A-Za-z0-9-]{20,}\b/,
  },
  {
    id: 'stripe-live-key',
    why: 'Stripe live secret/restricted key',
    re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/,
  },
  {
    id: 'google-service-account-private-key',
    why: 'a Google service-account JSON blob carrying its private key',
    re: /"private_key"\s*:\s*"-----BEGIN/,
  },
  {
    id: 'npm-token',
    why: 'npm publish token',
    re: /\bnpm_[A-Za-z0-9]{36}\b/,
  },
];

// Paths that must not exist in the tree at all. `.env.example` / `.env.sample` are documentation and
// are allowed by the negative lookahead.
const FORBIDDEN_PATH = /(^|\/)\.env(?!\.(example|sample|template|schema)$)[A-Za-z0-9._-]*$|(^|\/)\.npmrc\.local$|(^|\/)(id_rsa|id_ed25519)$/;

/**
 * Accepted findings. Every entry needs a reason and a narrow scope (a file *and* a rule) — an
 * allow-list that can swallow whole directories defeats the point of the scan. Empty today.
 */
const ALLOW = [
  // { path: 'tests/fixtures/x.mjs', rule: 'private-key-block', reason: '…' },
];

/* -------------------------------------------------------------------- walk ---- */

const gitFiles = () => {
  try {
    const out = execFileSync('git', ['-C', rootDir, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
};

const tracked = gitFiles();
const listed = tracked
  ? { files: tracked, source: 'git ls-files (tracked only)' }
  : (() => {
      // Fallback for a directory that is not a checkout: walk it, skipping the noise.
      const skip = new Set(['node_modules', '.git', 'dist', 'artifacts', 'target']);
      const acc = [];
      const walk = (dir, rel = '') => {
        for (const name of fs.readdirSync(dir)) {
          if (skip.has(name)) continue;
          const abs = path.join(dir, name);
          const relPath = rel ? `${rel}/${name}` : name;
          const st = fs.lstatSync(abs);
          if (st.isDirectory()) walk(abs, relPath);
          else if (st.isFile()) acc.push(relPath);
        }
      };
      walk(rootDir);
      return { files: acc, source: 'directory walk (no git repository)' };
    })();

const findings = [];
const allowHits = [];
let scanned = 0;
let bytes = 0;

const MAX_BYTES = 4 * 1024 * 1024;

for (const rel of listed.files) {
  const normalized = rel.replace(/\\/g, '/');
  if (FORBIDDEN_PATH.test(normalized)) {
    findings.push({ rule: 'env-or-key-file', path: normalized, line: 0, why: 'credential file committed to the tree' });
    continue;
  }
  const abs = path.join(rootDir, normalized);
  let buf;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > MAX_BYTES) continue;
    buf = fs.readFileSync(abs);
  } catch {
    continue; // tracked-but-deleted during the scan; git status covers that case
  }
  if (buf.includes(0)) continue; // binary
  const text = buf.toString('utf8');
  scanned++;
  bytes += buf.length;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const rule of RULES) {
      if (!rule.re.test(lines[i])) continue;
      const hit = { rule: rule.id, path: normalized, line: i + 1, why: rule.why };
      const allowed = ALLOW.find((a) => a.path === normalized && a.rule === rule.id);
      if (allowed) allowHits.push({ ...hit, reason: allowed.reason });
      else findings.push(hit);
    }
  }
}

const summary = {
  root: rootDir,
  source: listed.source,
  filesScanned: scanned,
  bytesScanned: bytes,
  rules: RULES.length,
  findings: findings.length,
  allowlisted: allowHits.length,
};

if (asJson) {
  console.log(JSON.stringify({ summary, findings, allowHits }, null, 2));
  process.exit(findings.length ? 1 : 0);
}

for (const f of findings) console.error(`FINDING  ${f.rule}  ${f.path}:${f.line}  — ${f.why}`);
for (const f of allowHits) console.log(`allowed  ${f.rule}  ${f.path}:${f.line}  — ${f.reason}`);

if (!quiet) {
  console.log(
    `secret scan: ${scanned} tracked text files, ${(bytes / 1024 / 1024).toFixed(1)} MB, ${RULES.length} rules — ` +
      `${findings.length} finding(s), ${allowHits.length} allow-listed`,
  );
}
if (findings.length) {
  console.error('secret scan: FAILED');
  process.exit(1);
}
console.log('secret scan: clean');
