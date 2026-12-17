/**
 * The website-wide image audit: discovery + assessments + a deterministic sort/filter window.
 *
 * The endpoint and the screen both read this, so "the 12 images on page X" means the same thing in
 * the JSON and in the table. Totals are always computed over the WHOLE set, never over the returned
 * window — a filtered list that reported its own length as the site total is the kind of number this
 * product refuses to print.
 */
import { discoverSiteImages } from './discover.mjs';
import { assessSite } from './assess.mjs';
import { DEFAULT_LIMITS } from './security.mjs';

export const SORTS = Object.freeze(['severity', 'size', 'src', 'page', 'alt']);
export const SEVERITIES = Object.freeze(['problem', 'unknown', 'ok', 'not-applicable']);

const rowBytes = (row) => (row.file && row.file.bytes) || 0;

function rowOf(occurrence, baseUrl) {
  const absolute = (() => {
    const kind = occurrence.resolution && occurrence.resolution.kind;
    if (kind === 'remote') return occurrence.src;
    if (kind !== 'local') return null;
    const base = String(baseUrl || '').replace(/\/+$/, '');
    return base ? base + '/' + occurrence.resolution.rel.split('/').map(encodeURIComponent).join('/') : null;
  })();
  const problems = occurrence.assessments.filter((a) => a.state === 'problem').map((a) => a.id);
  const unknowns = occurrence.assessments.filter((a) => a.state === 'unknown').map((a) => a.id);
  return {
    key: occurrence.key,
    src: occurrence.src,
    absoluteUrl: absolute,
    pageId: occurrence.pageId,
    pageUrl: occurrence.pageUrl,
    pageTitle: occurrence.pageTitle,
    keyphrase: occurrence.keyphrase || null,
    alt: occurrence.alt,
    altMissing: occurrence.alt === null || occurrence.alt === undefined,
    altEmpty: occurrence.alt === '',
    title: occurrence.title,
    widthAttr: occurrence.widthAttr,
    heightAttr: occurrence.heightAttr,
    role: occurrence.role,
    decorative: occurrence.decorative,
    kind: occurrence.kind,
    lazy: occurrence.lazy,
    file: occurrence.file
      ? { rel: occurrence.file.rel, bytes: occurrence.file.bytes, format: occurrence.file.format, mime: occurrence.file.mime, width: occurrence.file.width, height: occurrence.file.height, vector: !!occurrence.file.vector }
      : null,
    references: occurrence.references || [],
    resolution: { kind: occurrence.resolution.kind, rel: occurrence.resolution.rel || null, host: occurrence.resolution.host || null, reason: occurrence.resolution.reason || null },
    assessments: occurrence.assessments,
    counts: occurrence.counts,
    severity: occurrence.severity,
    severityRank: occurrence.severityRank,
    problems,
    unknowns,
  };
}

/** `?severity=problem&check=alt_missing&state=problem&format=jpeg&alt=missing&oversized=1&q=…` */
export function matchesFilters(row, filters = {}) {
  const severity = String(filters.severity || '').toLowerCase();
  if (severity && severity !== 'all' && row.severity !== severity) return false;

  const check = String(filters.check || '').trim();
  if (check) {
    const wanted = String(filters.state || 'problem').toLowerCase();
    const found = row.assessments.find((a) => a.id === check);
    if (!found) return false;
    if (wanted !== 'any' && found.state !== wanted) return false;
  }

  const format = String(filters.format || '').toLowerCase();
  if (format && format !== 'all') {
    if (format === 'none') { if (row.file) return false; }
    else if (!row.file || row.file.format !== format) return false;
  }

  const alt = String(filters.alt || '').toLowerCase();
  if (alt && alt !== 'all') {
    if (alt === 'missing' && !row.altMissing) return false;
    if (alt === 'empty' && !row.altEmpty) return false;
    if (alt === 'duplicate' && !row.problems.includes('alt_duplicate')) return false;
    if (alt === 'generic' && !row.problems.includes('alt_generic')) return false;
  }

  if (filters.oversized === true || filters.oversized === '1' || filters.oversized === 'true') {
    if (!row.problems.includes('size')) return false;
  }

  const page = String(filters.page || '').trim();
  if (page && row.pageUrl !== page) return false;

  const needle = String(filters.q || '').trim().toLowerCase();
  if (needle) {
    const haystack = [row.src, row.alt || '', row.pageUrl, row.pageTitle || '', row.keyphrase || '', row.file ? row.file.rel : '']
      .join(' ').toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

export function sortRows(rows, sort = 'severity') {
  const key = SORTS.includes(sort) ? sort : 'severity';
  const copy = rows.slice();
  if (key === 'size') {
    return copy.sort((a, b) => rowBytes(b) - rowBytes(a) || (a.src < b.src ? -1 : a.src > b.src ? 1 : 0));
  }
  if (key === 'src') return copy.sort((a, b) => (a.src < b.src ? -1 : a.src > b.src ? 1 : a.key < b.key ? -1 : 1));
  if (key === 'page') return copy.sort((a, b) => (a.pageUrl < b.pageUrl ? -1 : a.pageUrl > b.pageUrl ? 1 : rowBytes(b) - rowBytes(a)));
  if (key === 'alt') return copy.sort((a, b) => ((a.alt || '\uffff') < (b.alt || '\uffff') ? -1 : (a.alt || '\uffff') > (b.alt || '\uffff') ? 1 : rowBytes(b) - rowBytes(a)));
  // severity: worst first, then heaviest file, then path — so the same data always sorts the same way
  return copy.sort((a, b) => b.severityRank - a.severityRank || rowBytes(b) - rowBytes(a) || (a.src < b.src ? -1 : a.src > b.src ? 1 : 0));
}

/**
 * The whole audit.
 *
 * @param {{ pages:object[], root?:string, baseUrl?:string, limits?:object,
 *           filters?:object, sort?:string, limit?:number, offset?:number }} input
 */
export function buildAudit({ pages = [], root = '', baseUrl = '', limits = DEFAULT_LIMITS, filters = {}, sort = 'severity', limit = 200, offset = 0 } = {}) {
  const discovery = discoverSiteImages({ pages, root, baseUrl, limits });
  const assessed = assessSite(discovery.occurrences, { limits });
  const rows = assessed.occurrences.map((occurrence) => rowOf(occurrence, baseUrl));

  const filtered = rows.filter((row) => matchesFilters(row, filters));
  const sorted = sortRows(filtered, sort);
  const start = Math.max(0, Math.floor(Number(offset) || 0));
  const window = sorted.slice(start, start + Math.max(1, Math.min(Number(limit) || 200, 2000)));

  const bytes = rows.reduce((sum, row) => sum + rowBytes(row), 0);
  const uniqueFiles = new Map();
  for (const row of rows) if (row.file) uniqueFiles.set(row.file.rel, row.file);
  const uniqueBytes = [...uniqueFiles.values()].reduce((sum, file) => sum + (file.bytes || 0), 0);
  const heaviest = rows.reduce((max, row) => (rowBytes(row) > rowBytes(max) ? row : max), { file: null });

  const totals = {
    ...discovery.totals,
    occurrences: rows.length,
    imagesWithProblems: rows.filter((r) => r.severity === 'problem').length,
    imagesUnknown: rows.filter((r) => r.severity === 'unknown').length,
    imagesOk: rows.filter((r) => r.severity === 'ok').length,
    imagesNotApplicable: rows.filter((r) => r.severity === 'not-applicable').length,
    oversize: rows.filter((r) => r.problems.includes('size')).length,
    missingAlt: rows.filter((r) => r.altMissing).length,
    emptyAltInformative: rows.filter((r) => r.altEmpty && r.kind !== 'decorative').length,
    emptyAltDecorative: rows.filter((r) => r.altEmpty && r.kind === 'decorative').length,
    duplicateAlt: rows.filter((r) => r.problems.includes('alt_duplicate')).length,
    genericAlt: rows.filter((r) => r.problems.includes('alt_generic')).length,
    stuffedAlt: rows.filter((r) => r.problems.includes('alt_stuffing')).length,
    badFilename: rows.filter((r) => r.problems.includes('filename')).length,
    badDimensions: rows.filter((r) => r.problems.includes('dimensions')).length,
    brokenReference: rows.filter((r) => r.problems.includes('reference')).length,
    remote: rows.filter((r) => r.resolution.kind === 'remote').length,
    bytes,
    uniqueFiles: uniqueFiles.size,
    uniqueBytes,
    averageBytes: rows.length ? Math.round(bytes / rows.length) : 0,
    heaviest: heaviest.file ? { src: heaviest.src, pageUrl: heaviest.pageUrl, bytes: heaviest.file.bytes, format: heaviest.file.format } : null,
    filtered: filtered.length,
    shown: window.length,
  };

  const byAssessment = {};
  for (const id of assessed.assessmentIds) {
    byAssessment[id] = { problem: 0, unknown: 0, ok: 0, 'not-applicable': 0 };
    for (const row of rows) {
      for (const one of row.assessments) if (one.id === id) byAssessment[id][one.state]++;
    }
  }

  return {
    rows: window,
    totals,
    byAssessment,
    assessmentIds: assessed.assessmentIds,
    pages: discovery.pages,
    sources: discovery.sources,
    limitations: [...discovery.limitations, ...(assessed.occurrences.some((o) => o.resolution && o.resolution.kind === 'remote')
      ? ['a remote image is reported, never fetched: its byte size and intrinsic dimensions stay unknown'] : [])],
    sortedBy: SORTS.includes(sort) ? sort : 'severity',
    filters,
    offset: start,
    limit: window.length,
    hasMore: start + window.length < filtered.length,
  };
}

export default { buildAudit, matchesFilters, sortRows, SORTS, SEVERITIES };
