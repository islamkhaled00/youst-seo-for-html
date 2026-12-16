/**
 * Environment reads that survive the rename.
 *
 * `envGet('PORT')` returns RANKMADAR_PORT, or YOUST_PORT when the canonical name is absent.
 * The canonical name always wins, so an operator can migrate one variable at a time. When a
 * legacy name is used a single warning is printed per process — noisy enough to be noticed,
 * quiet enough not to flood a request log.
 */
import { ENV_PREFIX, ENV_PREFIX_LEGACY } from './consts.mjs';

export const ENV_WARNED = new Set();

/** Which variables were actually resolved from the legacy name (introspection + tests). */
const legacyUsed = new Set();

export function envGet(name, env = process.env) {
  const canonical = ENV_PREFIX + name;
  if (env[canonical] !== undefined && env[canonical] !== '') return env[canonical];
  const legacy = ENV_PREFIX_LEGACY + name;
  if (env[legacy] !== undefined && env[legacy] !== '') {
    legacyUsed.add(legacy);
    warnLegacyEnv(legacy);
    return env[legacy];
  }
  return undefined;
}

export function envHas(name, env = process.env) {
  return envGet(name, env) !== undefined;
}

export function legacyEnvInUse() {
  return [...legacyUsed].sort();
}

export function warnLegacyEnv(legacyName, stream = process.stderr) {
  if (ENV_WARNED.has(legacyName)) return;
  ENV_WARNED.add(legacyName);
  if (typeof stream?.write !== 'function') return;
  stream.write(`[rankmadar] ${legacyName} is deprecated — it still works, rename it to ${ENV_PREFIX}${legacyName.slice(ENV_PREFIX_LEGACY.length)}\n`);
}
