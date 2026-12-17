/**
 * @rankmadar/images — Image SEO for stored pages.
 *
 * The module is four pure layers plus one optional dependency:
 *
 *   extract.mjs   HTML → declared images (alt null vs '', decorative hints, picture/source, social metas)
 *   discover.mjs  records + website root → real files (bytes, signature, intrinsic size), no fetching
 *   assess.mjs    eleven deterministic checks with an id, a state and evidence
 *   audit.mjs     the whole website: totals, filters, sorting, per-page references
 *   optimise.mjs  sharp-backed re-encode/convert/resize with measured bytes, backups and restore
 *   security.mjs  path containment, signature sniffing, byte/pixel caps, concurrency limit
 *
 * HTTP lives in `server/images.mjs`; the screen lives in `dashboard/src/features/images`.
 */
export * from './extract.mjs';
export * from './security.mjs';
export * from './discover.mjs';
export * from './assess.mjs';
export * from './audit.mjs';
export * from './optimise.mjs';

export const IMAGE_SEO_VERSION = '1.0.0';
