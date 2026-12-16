/**
 * @rankmadar/next — make a static export SEO-complete without touching the source.
 *
 * Two entry points:
 *   processOutput(dir, opts)  → the real work, framework-agnostic (also used by CLI/CI)
 *   withRankMadar(nextConfig) → wraps a Next config so the work runs after build
 *
 * Design choices, deliberately:
 *   • never overwrite an existing value unless `overwrite: true` (default: only missing)
 *   • no .bak files here — a build output is regenerated, so we write a report instead
 *   • idempotent: a second run must change nothing
 */
import fs from 'node:fs';
import path from 'node:path';
import { readFields } from '@rankmadar/core';

const SKIP = new Set(['_next', 'assets', 'img', 'media', 'fonts', 'static', 'node_modules']);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name), out); continue; }
    if (/\.html?$/i.test(e.name)) out.push(path.join(dir, e.name));   // Next emits about.html, not about/index.html
  }
  return out;
}

const urlOf = (file, dir) => {
  const rel = '/' + path.relative(dir, file).split(path.sep).join('/');
  if (/\/index\.html?$/i.test(rel)) return rel.replace(/index\.html?$/i, '');
  return rel.replace(/\.html?$/i, '');            // /about.html → /about
};

function headBody(html) {
  const head = (html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [])[1] || '';
  const body = (html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i) || [])[1] || html;
  return { head, body };
}

function textOf(html) {
  return html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function firstSentence(body) {
  const t = textOf(body);
  const cut = t.split(/(?<=[.!؟])\s/)[0] || t;
  return cut.length > 158 ? cut.slice(0, 158).replace(/\s\S*$/, '') : cut;
}

/** Fill what is missing on one page. Returns { html, changed[] }. */
export function processPage(html, opts = {}) {
  if (!/<head\b/i.test(html)) return { html, changed: [] };
  const { head, body } = headBody(html);
  const f = readFields(html);
  const url = opts.url || '/';
  const base = (opts.base || f.canonical || '').replace(/\/$/, '');
  const changed = [];
  let h = html;

  const h1 = (body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const h1text = h1 ? textOf(h1) : '';
  // overwrite means "trust the page, not the stale tag" → prefer the H1 / body text
  const title = (opts.overwrite ? (h1text || f.title) : (f.title || h1text)) || opts.fallbackTitle || '';
  const desc = (opts.overwrite ? (firstSentence(body) || f.description) : (f.description || firstSentence(body))) || '';

  // an empty <title></title> is "present" to a naive check but has no value
  if (!f.title) h = h.replace(/<title[^>]*>\s*<\/title>/gi, '');
  if (!f.description) h = h.replace(/<meta[^>]*(?:name|property)=["'](?:description|og:description)["'][^>]*content=["']\s*["'][^>]*>/gi, '');

  const put = (needle, tag, label) => {
    if (!needle || h.includes(needle)) return;
    h = h.replace(/<\/head>/i, tag + '\n</head>');
    changed.push(label);
  };

  if ((!f.title || opts.overwrite) && title) {
    if (f.title && f.title !== title) h = h.replace(/<title[^>]*>[\s\S]*?<\/title>/i, '');
    put('<title>', '<title>' + esc(title) + '</title>', 'title');
  }
  if ((!f.description || opts.overwrite) && desc) {
    if (f.description) h = h.replace(/<meta[^>]*name=["']description["'][^>]*>/i, '');
    put('name="description"', '<meta name="description" content="' + esc(desc) + '">', 'description');
  }
  if (!f.canonical && base) {
    put('rel="canonical"', '<link rel="canonical" href="' + esc(base + url) + '">', 'canonical');
  }
  if (!/property=["']og:title["']/i.test(h) && title) {
    put('og:title', '<meta property="og:title" content="' + esc(title) + '">', 'og:title');
  }
  if (!/property=["']og:description["']/i.test(h) && desc) {
    put('og:description', '<meta property="og:description" content="' + esc(desc) + '">', 'og:description');
  }
  if (!/property=["']og:type["']/i.test(h)) put('og:type', '<meta property="og:type" content="website">', 'og:type');
  if (!/property=["']og:url["']/i.test(h) && base) put('og:url', '<meta property="og:url" content="' + esc(base + url) + '">', 'og:url');
  if (!/name=["']twitter:card["']/i.test(h)) put('twitter:card', '<meta name="twitter:card" content="summary_large_image">', 'twitter:card');

  if (opts.schema && !/application\/ld\+json/i.test(h)) {
    const data = {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: title || undefined,
      description: desc || undefined,
      url: base ? base + url : undefined,
    };
    h = h.replace(/<\/head>/i, '<script type="application/ld+json">' + JSON.stringify(data) + '</script>\n</head>');
    changed.push('json-ld');
  }

  return { html: h, changed };
}

/** Fill a whole build output + write sitemap.xml and a report. */
export function processOutput(dir, opts = {}) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root)) throw new Error('output dir not found: ' + root);
  const files = walk(root);
  const base = (opts.base || '').replace(/\/$/, '');
  const report = { at: new Date().toISOString(), dir: root, base, pages: 0, changed: 0, files: [], sitemap: false };

  for (const file of files) {
    const url = urlOf(file, root);
    const html = fs.readFileSync(file, 'utf8');
    const r = processPage(html, Object.assign({}, opts, { url, base }));
    report.pages++;
    if (r.changed.length && r.html !== html) {
      fs.writeFileSync(file, r.html);
      report.changed++;
      report.files.push({ url, changed: r.changed });
    }
  }

  if (opts.sitemap !== false && base) {
    const urls = files.map((f) => {
      const url = urlOf(f, root);
      const st = fs.statSync(f);
      return '<url><loc>' + esc(base + url) + '</loc><lastmod>' + new Date(st.mtimeMs).toISOString().slice(0, 10) + '</lastmod></url>';
    }).join('\n');
    fs.writeFileSync(path.join(root, 'sitemap.xml'),
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n');
    report.sitemap = true;
  }

  if (opts.report !== false) {
    fs.writeFileSync(path.join(root, 'rankmadar-report.json'), JSON.stringify(report, null, 2) + '\n');
  }
  return report;
}

/**
 * Wrap a Next config.
 *
 * VERIFIED LIMITATION (Next 15, output: 'export'): the webpack `done` hook runs
 * when the compilation finishes — BEFORE `next export` writes out/. So this
 * wrapper is best-effort and must not be relied on. The supported lifecycle is:
 *
 *     "build": "next build && rankmadar-next --site out --base https://site"
 *
 * Measured in scripts/verify-next.mjs against a real Next app.
 */
export function withRankMadar(nextConfig = {}, opts = {}) {
  const outDir = opts.outDir || 'out';
  return Object.assign({}, nextConfig, {
    webpack(config, ctx) {
      const base = nextConfig.webpack ? nextConfig.webpack(config, ctx) : config;
      base.plugins = base.plugins || [];
      base.plugins.push({
        apply(compiler) {
          compiler.hooks.done.tapPromise('RankMadarAfterBuild', async () => {
            try {
              const dir = path.join(compiler.context || process.cwd(), outDir);
              if (!fs.existsSync(dir)) {
                console.warn('[rankmadar] out/ not written yet — run `rankmadar-next --site ' + outDir + '` after next build');
                return;
              }
              const r = processOutput(dir, opts);
              console.log('[rankmadar] pages %d · changed %d · sitemap %s', r.pages, r.changed, r.sitemap ? 'yes' : 'no');
            } catch (e) {
              console.warn('[rankmadar] post-build skipped:', e.message);
            }
          });
        },
      });
      return base;
    },
  });
}

/** Deprecated alias: the wrapper was `withYoust` before the rename. Same function. */
export const withYoust = withRankMadar;

export default { processPage, processOutput, withRankMadar, withYoust };
