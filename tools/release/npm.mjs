/**
 * npm invocation that survives paths containing spaces.
 *
 * On Windows `npm` is a .cmd shim, and running it through a shell means every argument is
 * re-parsed — the repository path here is "E:/rankmadar seo plugin/…", which a shell splits into
 * three arguments. Node ships its own npm as a plain script, so we call that script with the
 * current node binary and an argument array instead: no shell, no quoting, same npm.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

function npmCli() {
  const dir = path.dirname(process.execPath);
  const candidates = [
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

export const NPM_CLI = npmCli();

/** Run npm synchronously. Returns stdout as a string; throws on non-zero exit. */
export function npmSync(args, { cwd = process.cwd(), env = process.env } = {}) {
  if (NPM_CLI) {
    return execFileSync(process.execPath, [NPM_CLI, ...args], {
      cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  if (process.platform === 'win32') {
    throw Object.assign(new Error('npm-cli.js not found next to ' + process.execPath), { code: 'ENONPM' });
  }
  return execFileSync('npm', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Run npm and keep the exit code, for steps where a failure is the expected outcome. */
export function npmTry(args, { cwd = process.cwd(), env = process.env } = {}) {
  const r = NPM_CLI
    ? spawnSync(process.execPath, [NPM_CLI, ...args], { cwd, env, encoding: 'utf8' })
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, env, encoding: 'utf8', shell: process.platform === 'win32' });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', signal: r.signal };
}

export function npmVersion(env = process.env) {
  const r = NPM_CLI ? spawnSync(process.execPath, [NPM_CLI, '--version'], { env, encoding: 'utf8' }) : spawnSync('npm', ['--version'], { env, encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0 ? String(r.stdout).trim() : null;
}

export default { npmSync, npmTry, npmVersion, NPM_CLI };
