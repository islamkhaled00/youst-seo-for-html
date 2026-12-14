/**
 * Refuse to resolve `yoastseo` — for both module systems, in one process.
 *
 * The vendor package is no longer installed, so this hook exists to prove the negative: with
 * resolution refused outright, the product's analysis path still answers with real values. It is
 * installed through `module.registerHooks` (Node >= 22.15 / 24), which applies to ESM `import`
 * *and* CommonJS `require` — the two ways a vendored engine used to be reached. This must be loaded
 * with `--import` so the hooks are registered before the application code is read.
 */
import { registerHooks } from 'node:module';

const BLOCKED = /^yoastseo(\/|$)/;

registerHooks({
  resolve(specifier, context, next) {
    if (BLOCKED.test(specifier)) {
      const err = new Error('BLOCKED_LEGACY_IMPORT: ' + specifier);
      err.code = 'BLOCKED_LEGACY_IMPORT';
      throw err;
    }
    return next(specifier, context);
  },
});
