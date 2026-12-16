/**
 * Measured title width — the number the search result actually respects.
 *
 * Written by `cli/title-width.mjs` (`rankmadar-data/title-width.json`). Consumers
 * must treat a missing entry as "not measured" and fall back to characters,
 * never as "fits".
 */
import fs from 'node:fs';
import path from 'node:path';

export const MAX_TITLE_PX = 600;
export const NEAR_TITLE_PX = 558;

export function loadWidths(site) {
  const f = path.join(site, 'rankmadar-data', 'title-width.json');
  try {
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { file: f, at: d.at, font: d.font, max: d.max || MAX_TITLE_PX, pages: d.pages || {} };
  } catch {
    return { file: f, at: null, font: null, max: MAX_TITLE_PX, pages: {} };
  }
}

export function widthOf(store, url) {
  const key = String(url).replace(/\/index\.html?$/i, '/');
  const v = store.pages[key] || store.pages[key.replace(/\/$/, '') + '/'];
  return v ? { px: v.px, chars: v.chars, measured: true } : { px: null, chars: null, measured: false };
}

export function verdict(px, max = MAX_TITLE_PX) {
  if (px == null) return { level: 'unmeasured', label: 'غير مقاس' };
  if (px > max) return { level: 'over', label: 'أطول من ' + max + 'px' };
  if (px > max * 0.93) return { level: 'near', label: 'قريب من الحد' };
  return { level: 'ok', label: 'داخل الحد' };
}

/** Character budget that keeps a measured title inside `max`, using its own px/char ratio. */
export function charBudget(px, chars, max = MAX_TITLE_PX) {
  if (!px || !chars) return null;
  const perChar = px / chars;
  return Math.max(25, Math.floor(max / perChar) - 1);
}

export default { loadWidths, widthOf, verdict, charBudget, MAX_TITLE_PX };
