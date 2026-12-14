/**
 * A module loader that refuses to resolve `yoastseo`.
 *
 * Used as evidence, not as a convenience: if the analysis path imports or requires the legacy
 * engine, this makes the run fail loudly instead of quietly falling back.
 */
export async function resolve(specifier, context, next) {
  if (/^yoastseo(\/|$)/.test(specifier)) {
    throw new Error('BLOCKED_LEGACY_IMPORT: ' + specifier);
  }
  return next(specifier, context);
}
