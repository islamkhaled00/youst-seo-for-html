/**
 * Refuse to resolve `yoastseo` — for both module systems, in one process.
 *
 * `module.registerHooks` (Node >= 22.15 / 24) installs in-thread synchronous hooks that apply to
 * ESM `import` *and* CommonJS `require`, which matters here because the legacy engine is a CJS
 * module (`engine/entry.js` does `require('yoastseo')`). This must be loaded with `--import` so the
 * hooks are registered before the application code is read.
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
