/**
 * @rankmadar/editor — the embedded editor shell and its assets.
 *
 * The UI is plain HTML/CSS/JS with no framework and no CDN: the server streams
 * these three files, and any admin panel can either embed the page in an iframe
 * or copy `.rankmadar/editor/` next to its own assets. All analysis comes from the
 * authenticated API — the frontend never scores anything itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EDITOR_VERSION = '1.0.0';
// The analysis layer (UX-E2) ships as three classic scripts next to the editor: grouping, deterministic
// recommendations and the renderer. They must be in this list or the installer never copies them.
// `layout.css` is the three-region workspace (header / content / inspector) and `brand/*` is the
// approved logo the header shows — both must be in this list or the installer never copies them.
export const EDITOR_ASSETS = Object.freeze([
  'editor.css', 'layout.css', 'editor.js',
  'brand/rankmadar-logo.png',
  'analysis/copy.js', 'analysis/recommend.js', 'analysis/render.js', 'analysis/integrate.js',
]);

const here = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(here, '..', 'assets');

/** Read one shipped asset. Throws instead of serving a half-installed package. */
export function editorAsset(name) {
  if (!EDITOR_ASSETS.includes(name)) throw Object.assign(new Error('unknown editor asset: ' + name), { code: 'ENOASSET' });
  const file = path.join(assetsDir, name);
  if (!fs.existsSync(file)) throw Object.assign(new Error('editor asset missing on disk: ' + name), { code: 'ENOASSET' });
  return fs.readFileSync(file);
}

/** The page shell. Language and direction are decided here, not in the browser. */
export function editorHtml({ lang = 'ar', title = 'RankMadar', apiBase = '/api/v1', assetBase = '/__rankmadar/editor' } = {}) {
  const l = lang === 'en' ? 'en' : 'ar';
  const dir = l === 'ar' ? 'rtl' : 'ltr';
  return `<!DOCTYPE html>
<html lang="${l}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="${assetBase}/editor.css?v=${EDITOR_VERSION}">
<link rel="stylesheet" href="${assetBase}/layout.css?v=${EDITOR_VERSION}">
</head>
<body>
<div id="rankmadar-editor" data-api="${apiBase}" data-assets="${assetBase}" data-lang="${l}" data-version="${EDITOR_VERSION}">
  <div class="ye-boot"><span class="ye-spinner"></span><span data-i18n="loading">…</span></div>
</div>
<script src="${assetBase}/analysis/copy.js?v=${EDITOR_VERSION}"></script>
<script src="${assetBase}/analysis/recommend.js?v=${EDITOR_VERSION}"></script>
<script src="${assetBase}/analysis/render.js?v=${EDITOR_VERSION}"></script>
<script src="${assetBase}/analysis/integrate.js?v=${EDITOR_VERSION}"></script>
<script src="${assetBase}/editor.js?v=${EDITOR_VERSION}"></script>
</body>
</html>`;
}
