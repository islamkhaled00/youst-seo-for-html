/**
 * The SEO workflow: authorised repository → proposed metadata → branch → commit → pull request.
 *
 * Rules this module enforces (they are the reason it exists in this shape):
 *
 *   • access is resolved through the API on every run — `client.getInstallationRepository()`
 *     asks GitHub, so a repository removed from the installation cannot be worked on from a
 *     stale list kept in our own store;
 *   • the App's own permissions are checked before the first read: without `contents:write`
 *     and `pull_requests:write` the run refuses instead of failing halfway through a commit;
 *   • the analysis is the EXISTING independent analyser (`analyzeIndependent`), injected so the
 *     same code path can be exercised offline;
 *   • writing is pull-request-only: a new branch, a commit that contains exactly the files that
 *     produced a proposal, and a PR whose body carries the before/after evidence. The default
 *     branch is only ever read, and a branch name that resolves to it is refused;
 *   • every path written is re-checked against the discovery verdict (`isEligiblePath`) before a
 *     blob is created, so a proposal cannot smuggle in a second file.
 */
import { detectStructure, isEligiblePath } from './discovery.mjs';
import { proposeMetadata, htmlToText, extractHeadings, extractMetadata } from './metadata.mjs';

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });

/** The real analyser, loaded lazily so importing this module never touches WASM. */
export async function defaultAnalyzer(input) {
  const mod = await import('@rankmadar/core/lib/independent-analysis.mjs');
  return mod.analyzeIndependent(input);
}

const stamp = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + '-' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds());
};

/** `rankmadar/seo-20261215-101500` — deterministic for a given clock, never the default branch. */
export function branchNameFor(now, prefix = 'rankmadar/seo') {
  return prefix + '-' + stamp(now);
}

const cell = (v) => String(v == null ? '—' : v).replace(/\|/g, '\\|').replace(/\n/g, ' ');

/**
 * Run the workflow.
 *
 * @param {object} o
 * @param {import('./client.mjs').GithubClient} o.client
 * @param {string|number} o.installationId
 * @param {string} o.repository          `owner/name`
 * @param {string} [o.keyphrase]
 * @param {number} [o.now]
 * @param {Function} [o.analyzer]        (input) => analysis  (injected in tests)
 * @param {number} [o.maxFiles]          cap on files read+proposed per run
 * @param {string} [o.branchPrefix]
 * @param {string} [o.language]          'en' | 'ar'
 * @returns {Promise<object>} see the four `status` shapes below
 */
export async function runSeoWorkflow({
  client, installationId, repository, keyphrase = '', now = Date.now(),
  analyzer = defaultAnalyzer, maxFiles = 10, branchPrefix = 'rankmadar/seo', language = null,
} = {}) {
  if (!client) throw fail('EConfig', 'client is required');
  if (!installationId) throw fail('EConfig', 'installationId is required');
  if (!/^[^/\s]+\/[^/\s]+$/.test(String(repository || ''))) throw fail('ERepo', 'repository must be owner/name');
  const [owner, name] = String(repository).split('/');

  /* 1 — the App's own permissions, from the token exchange itself */
  const token = await client.installationToken(installationId);
  const perms = (token && token.permissions) || {};
  if (perms.contents !== 'write') throw fail('EPermission', 'the App installation does not grant contents:write');
  if (perms.pull_requests !== 'write') throw fail('EPermission', 'the App installation does not grant pull_requests:write');

  /* 2 — the repository, as GitHub sees it right now (never a cached list) */
  const repo = await client.getInstallationRepository(installationId, owner + '/' + name);
  if (!repo || repo.id == null) throw fail('ERepo', 'repository not visible to this installation');
  if (repo.archived) throw fail('ERepo', 'repository is archived');
  const defaultBranch = repo.default_branch;
  if (!defaultBranch) throw fail('ERepo', 'repository has no default branch');

  /* 3 — structure */
  const tree = await client.listTree(installationId, owner + '/' + name, defaultBranch);
  let packageJson = null;
  try {
    const pkg = await client.readFile(installationId, owner + '/' + name, 'package.json', defaultBranch);
    if (pkg && pkg.content) packageJson = JSON.parse(pkg.content);
  } catch { packageJson = null; }              // no/invalid package.json is not an error: structure falls back to files
  const discovery = detectStructure(tree, { packageJson });
  if (!discovery.eligible.length) {
    return { status: 'refused', code: 'ENoEligibleFiles', structure: discovery.structure, evidence: discovery.evidence, scanned: [] };
  }

  /* 4 — read, analyse, propose */
  const scanned = [];
  const changes = [];
  const eligible = discovery.eligible.slice(0, Math.max(1, Number(maxFiles) || 10));
  const keyphraseOf = String(keyphrase || '').trim();

  for (const path of eligible) {
    const file = await client.readFile(installationId, owner + '/' + name, path, defaultBranch);
    if (!file) { scanned.push({ path, status: 'missing' }); continue; }
    const source = file.content;
    const declared = extractMetadata(source);
    const headings = extractHeadings(source);
    const content = htmlToText(source);
    const slug = path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
    const localKeyphrase = keyphraseOf || (headings.find((h) => h.level === 1) || {}).text || '';
    const analysis = await analyzer({
      content,
      title: declared.title || '',
      description: declared.description || '',
      slug,
      keyphrase: localKeyphrase,
      headings: headings.map((h) => h.text),
      headingsText: headings.map((h) => h.text).join(' '),
      lang: language || (declared.lang === 'ar' ? 'ar' : 'en'),
      permalink: (repo.html_url || '') + '/' + path.replace(/(^|\/)index\.html?$/i, ''),
    });

    const proposal = proposeMetadata({ source, structure: discovery.structure, analysis, keyphrase: localKeyphrase });
    if (proposal.skipped) { scanned.push({ path, status: 'skipped', reason: proposal.skipped, scores: analysis && analysis.scores }); continue; }
    if (!isEligiblePath(discovery.structure, path)) { scanned.push({ path, status: 'refused', reason: 'path is not eligible for this structure' }); continue; }

    scanned.push({ path, status: 'proposed', changed: proposal.changed, scores: analysis && analysis.scores });
    changes.push({ path, ...proposal });
  }

  if (!changes.length) {
    return { status: 'no-change', structure: discovery.structure, evidence: discovery.evidence, branch: null, files: [], scanned };
  }

  /* 5 — branch (never the default branch) */
  const branch = branchNameFor(now, branchPrefix);
  if (branch === defaultBranch || defaultBranch.startsWith(branch + '/')) {
    throw fail('EProtected', 'refusing to write to the default branch ' + defaultBranch);
  }
  const head = await client.getRef(installationId, owner + '/' + name, defaultBranch);
  const headSha = head && head.object && head.object.sha;
  if (!headSha) throw fail('ERepo', 'cannot read the head of ' + defaultBranch);

  /* 6 — blobs, one tree containing ONLY the proposed files, one commit */
  const entries = [];
  for (const change of changes) {
    if (!isEligiblePath(discovery.structure, change.path)) throw fail('EPermission', 'refusing to write an ineligible path: ' + change.path);
    const sha = await client.createBlob(installationId, owner + '/' + name, change.content);
    entries.push({ path: change.path, mode: '100644', type: 'blob', sha });
  }
  const treeSha = await client.createTree(installationId, owner + '/' + name, headSha, entries);
  const commit = await client.createCommit(installationId, owner + '/' + name, {
    message: commitMessage({ changes, keyphrase: keyphraseOf }),
    tree: treeSha,
    parents: [headSha],
  });
  await client.createBranchRef(installationId, owner + '/' + name, branch, commit.sha);

  /* 7 — the pull request, with the evidence in the body */
  const body = pullRequestBody({ repository: owner + '/' + name, changes, scanned, structure: discovery.structure, defaultBranch });
  const pr = await client.openPullRequest(installationId, owner + '/' + name, {
    title: prTitle(changes),
    head: branch,
    base: defaultBranch,
    body,
  });

  return {
    status: 'opened',
    structure: discovery.structure,
    evidence: discovery.evidence,
    branch,
    base: defaultBranch,
    commitSha: commit.sha,
    treeSha,
    files: changes.map((c) => ({ path: c.path, changed: c.changed, before: c.before, after: c.after, notes: c.notes })),
    pullRequest: { number: pr.number, url: pr.html_url, title: pr.title, head: branch, base: defaultBranch },
    scanned,
  };
}

export function commitMessage({ changes, keyphrase = '' } = {}) {
  const lines = [
    'RankMadar SEO: metadata proposal for ' + changes.length + ' file' + (changes.length === 1 ? '' : 's'),
    '',
    ...changes.map((c) => '- ' + c.path + ': ' + c.changed.join(', ')),
  ];
  if (keyphrase) lines.push('', 'Keyphrase: ' + keyphrase);
  lines.push('', 'Opened as a pull request by the RankMadar GitHub App. No other files were touched.');
  return lines.join('\n');
}

export function prTitle(changes) {
  const first = changes[0];
  const field = first.changed.includes('title') ? 'title' : 'description';
  return 'SEO: ' + changes.length + ' page' + (changes.length === 1 ? '' : 's') + ' — proposed ' + field + ' change';
}

/** Markdown body: a diff table per page plus the analyser evidence behind it. */
export function pullRequestBody({ repository, changes, scanned = [], structure, defaultBranch }) {
  const rows = [];
  for (const c of changes) {
    for (const field of c.changed) {
      rows.push('| `' + c.path + '` | ' + field + ' | ' + cell(c.before[field]) + ' | ' + cell(c.after[field]) + ' |');
    }
  }
  const skipped = scanned.filter((s) => s.status !== 'proposed');
  const scores = changes
    .map((c) => {
      const s = (c.evidence && c.evidence.scores) || {};
      return '- `' + c.path + '` — SEO ' + (s.seo == null ? 'unavailable' : s.seo) + ', readability ' + (s.readability == null ? 'unavailable' : s.readability);
    });

  return [
    '## RankMadar SEO — proposed metadata',
    '',
    'Analysed `' + repository + '` (' + structure + ') against `' + defaultBranch + '` and produced the changes below.',
    'Only the files listed here were read for a proposal and only those files are in this commit.',
    '',
    '| File | Field | Before | After |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '### Analysis (independent analyser, Rust/WASM scoring)',
    ...(scores.length ? scores : ['- no scores reported']),
    ...(skipped.length ? ['', '### Not changed', ...skipped.map((s) => '- `' + s.path + '` — ' + s.status + (s.reason ? ': ' + s.reason : ''))] : []),
    '',
    '---',
    'This pull request was opened by the RankMadar GitHub App. It never writes to `' + defaultBranch + '`;',
    'merging (or closing) is a decision for the repository\'s own reviewers.',
  ].join('\n');
}

export default { runSeoWorkflow, branchNameFor, commitMessage, prTitle, pullRequestBody, defaultAnalyzer };
