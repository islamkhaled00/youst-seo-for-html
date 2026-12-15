/**
 * Repository structure discovery.
 *
 * The GitHub App is handed a repository it has never seen, so the first thing it must do is
 * decide what kind of project this is and which files are eligible for a metadata change.
 * The rules are explicit and evidence-based: every verdict names the paths or dependencies it
 * was derived from, and an unknown project is treated as `static` only if it actually contains
 * HTML — otherwise nothing is eligible and the workflow refuses instead of guessing.
 *
 * Supported shapes:
 *   next-app     app router        app/**\/page.{js,jsx,ts,tsx}
 *   next-pages   pages router      pages/**\/*.{js,jsx,ts,tsx}
 *   express      server rendering  a dependency on express + html templates
 *   static       pre-built HTML    *.html outside build/dependency directories
 */

const EXCLUDED_DIRS = ['node_modules/', '.git/', '.next/', '.nuxt/', 'dist/', 'build/', 'out/', 'coverage/', 'vendor/', 'tmp/'];

const CODE_EXT = /\.(js|jsx|ts|tsx|mjs|cjs)$/i;
const HTML_EXT = /\.(html|htm)$/i;
const TEMPLATE_EXT = /\.(ejs|hbs|handlebars|njk|liquid)$/i;

const isExcluded = (p) => EXCLUDED_DIRS.some((d) => p.startsWith(d) || p.includes('/' + d));
const blobs = (tree) => (tree || []).filter((t) => t && t.type === 'blob' && t.path).map((t) => t.path);

/** `app/blog/page.tsx` → app router page. */
const APP_PAGE = /^app\/(?:.*\/)?page\.(js|jsx|ts|tsx)$/;
const APP_LAYOUT = /^app\/(?:.*\/)?layout\.(js|jsx|ts|tsx)$/;
const PAGES_PAGE = /^pages\/(?!_app\.|_document\.).+\.(js|jsx|ts|tsx)$/;

/**
 * @param {Array<{path:string,type:string}>} tree   git tree entries (recursive)
 * @param {{packageJson?:object}} [options]
 * @returns {{structure:string, evidence:string[], eligible:string[], counts:object}}
 */
export function detectStructure(tree, { packageJson = null } = {}) {
  const files = blobs(tree);
  const deps = { ...((packageJson && packageJson.dependencies) || {}), ...((packageJson && packageJson.devDependencies) || {}) };
  const evidence = [];

  const appPages = files.filter((p) => APP_PAGE.test(p));
  const appLayouts = files.filter((p) => APP_LAYOUT.test(p));
  const pagesRouter = files.filter((p) => PAGES_PAGE.test(p));
  const htmlFiles = files.filter((p) => HTML_EXT.test(p) && !isExcluded(p));
  const templates = files.filter((p) => TEMPLATE_EXT.test(p) && !isExcluded(p));
  const hasNextDep = !!deps.next;

  let structure = 'static';

  if (hasNextDep || appPages.length || pagesRouter.length) {
    if (appPages.length || appLayouts.length) {
      structure = 'next-app';
      evidence.push('app router files: ' + [...appPages, ...appLayouts].slice(0, 5).join(', '));
      if (hasNextDep) evidence.push('package.json depends on next');
    } else if (pagesRouter.length) {
      structure = 'next-pages';
      evidence.push('pages router files: ' + pagesRouter.slice(0, 5).join(', '));
      if (hasNextDep) evidence.push('package.json depends on next');
    }
  } else if (deps.express && (htmlFiles.length || templates.length)) {
    structure = 'express';
    evidence.push('package.json depends on express');
    evidence.push('templates: ' + [...htmlFiles, ...templates].slice(0, 5).join(', '));
  } else if (htmlFiles.length) {
    structure = 'static';
    evidence.push('html files: ' + htmlFiles.slice(0, 5).join(', '));
  } else if (deps.express) {
    structure = 'express';
    evidence.push('package.json depends on express (no templates found)');
  } else {
    evidence.push(files.length ? 'no recognised structure among ' + files.length + ' files' : 'empty repository');
  }

  const eligible = eligibleFor(structure, { appPages, appLayouts, pagesRouter, htmlFiles, templates, files });

  return {
    structure,
    evidence,
    eligible,
    counts: { files: files.length, appPages: appPages.length, pagesRouter: pagesRouter.length, htmlFiles: htmlFiles.length, templates: templates.length },
  };
}

function eligibleFor(structure, { appPages, appLayouts, pagesRouter, htmlFiles, templates }) {
  if (structure === 'next-app') return [...appPages, ...appLayouts].sort();
  if (structure === 'next-pages') return [...pagesRouter].sort();
  if (structure === 'express') return [...htmlFiles, ...templates].sort();
  if (structure === 'static') return [...htmlFiles].sort();
  return [];
}

/** Is this path one the workflow is allowed to write? (Used as a second gate before a commit.) */
export function isEligiblePath(structure, path) {
  if (!path || isExcluded(path)) return false;
  if (structure === 'next-app') return APP_PAGE.test(path) || APP_LAYOUT.test(path);
  if (structure === 'next-pages') return PAGES_PAGE.test(path);
  if (structure === 'express') return HTML_EXT.test(path) || TEMPLATE_EXT.test(path);
  if (structure === 'static') return HTML_EXT.test(path);
  return false;
}

export default { detectStructure, isEligiblePath };
