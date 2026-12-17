/**
 * Deterministic assessments for one image occurrence.
 *
 * Every check is a pure function of the discovery row: no clock, no network, no model, no random.
 * The same page and the same files always produce the same verdict — which is what makes the audit
 * screen explainable and the numbers in tests meaningful.
 *
 * States (the vocabulary the rest of the product already uses):
 *
 *   ok             — checked, and the image passes
 *   problem        — checked, and the image fails
 *   unknown        — the data needed to decide does not exist here (a remote file is never fetched,
 *                    a page with no keyphrase cannot be tested for stuffing)
 *   not-applicable — the check does not apply (an empty alt on a decorative image is CORRECT; a
 *                    data: URI has no filename to judge)
 *
 * The decorative-vs-informative distinction is not a warning in disguise: `decorative` is emitted as
 * `not-applicable` for a decorative image and `ok` for an informative one, and an empty alt on a
 * decorative image is never counted as a problem.
 */
import { cleanText, decodeEntities } from './extract.mjs';
import { stemOf } from './security.mjs';

export const ALT_MIN_CHARS = 10;
export const ALT_MAX_CHARS = 160;
export const GENERIC_ALT_MAX_TOKENS = 3;

/** Alts that describe nothing. Both languages the product ships, because a site mixes them. */
export const GENERIC_ALTS = Object.freeze([
  'image', 'images', 'img', 'photo', 'photos', 'picture', 'pictures', 'pic', 'pics', 'graphic',
  'graphics', 'banner', 'slider', 'hero', 'thumbnail', 'screenshot', 'untitled', 'default', 'test',
  'alt', 'alt text', 'no alt', 'click here', 'more', 'read more', 'logo', 'icon',
  'صورة', 'صوره', 'صورة 1', 'صورة1', 'صور', 'صوره رقم 1', 'صورة رقم 1', 'صورة جديدة',
  'صورة توضيحية', 'بدون وصف', 'لا يوجد', 'شعار', 'أيقونة', 'ايقونة', 'بانر', 'سلايدر',
]);

const CAMERA_STEM = /^(?:img|dsc|dscn|dscf|image|photo|photograph|pic|picture|p|pxl|capture|screenshot|untitled|file|asset|media|download|new)[-_ ]?\d{1,8}$/i;
const NUMERIC_STEM = /^\d{3,}$/;
const HASH_STEM = /^(?:[0-9a-f]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DIMENSION_PAIR = /^\d+x\d+$/i;

export const SEVERITY_RANK = Object.freeze({ problem: 3, unknown: 2, ok: 1, 'not-applicable': 0 });

/** The comparable form of an alt: entities decoded, lower-cased, whitespace collapsed. */
export function normaliseAlt(value) {
  return cleanText(decodeEntities(value), 500).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** How many times `needle` occurs in `haystack` (both normalised). '' is never counted. */
export function countPhrase(haystack, needle) {
  const text = normaliseAlt(haystack);
  const phrase = normaliseAlt(needle);
  if (!text || !phrase) return 0;
  let count = 0;
  let index = 0;
  while ((index = text.indexOf(phrase, index)) !== -1) {
    count++;
    index += phrase.length;
  }
  return count;
}

function repeatedTokenCount(alt) {
  const counts = new Map();
  for (const token of normaliseAlt(alt).split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  let worst = { token: null, count: 0 };
  for (const [token, count] of counts) if (count > worst.count) worst = { token, count };
  return worst;
}

/**
 * Is the file name a description or a serial number? `hero-team-photo.jpg` passes;
 * `IMG_2043.jpg`, `9f8e…c2.jpg` and `image1.png` do not.
 */
export function filenameVerdict(src) {
  const raw = String(src == null ? '' : src).split('#')[0].split('?')[0];
  const base = (raw.split('/').pop() || '');
  let decoded = base;
  try { decoded = decodeURIComponent(base); } catch { /* keep the raw form */ }
  const stem = stemOf(decoded);
  if (!stem) return { ok: false, reason: 'empty_filename', stem };
  if (CAMERA_STEM.test(stem)) return { ok: false, reason: 'camera_or_placeholder_name', stem };
  if (NUMERIC_STEM.test(stem)) return { ok: false, reason: 'numeric_only', stem };
  if (HASH_STEM.test(stem)) return { ok: false, reason: 'hash_only', stem };
  if (DIMENSION_PAIR.test(stem)) return { ok: false, reason: 'dimensions_only', stem };
  if (stem.trim().length < 3) return { ok: false, reason: 'too_short', stem };
  if (/\s/.test(stem)) return { ok: false, reason: 'contains_spaces', stem };
  if (/^(?:%[0-9a-f]{2}){3,}/i.test(stem)) return { ok: false, reason: 'opaque_encoding', stem };
  return { ok: true, reason: 'descriptive', stem };
}

function dimensionOf(raw) {
  if (raw == null || raw === '') return { state: 'absent', value: null };
  const text = String(raw).trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const value = Math.round(Number(text));
    return value > 0 ? { state: 'px', value } : { state: 'invalid', value: null };
  }
  return { state: 'not_px', value: null };
}

/** The classification the whole screen is organised around. */
export function imageKind(occurrence) {
  if (occurrence.decorative) return 'decorative';
  if (occurrence.alt !== null && occurrence.alt !== undefined && normaliseAlt(occurrence.alt)) return 'informative';
  return 'undetermined';
}

const check = (id, state, message, evidence = {}) => ({ id, state, rank: SEVERITY_RANK[state], message, evidence });

/**
 * Every assessment for one occurrence.
 *
 * @param {object} occurrence  a row from `discoverSiteImages`
 * @param {{ altIndex?: Map<string, object[]>, limits?: object }} [context]
 * @returns {{ assessments: object[], severity: string, severityRank: number, kind: string, counts: object }}
 */
export function assessOccurrence(occurrence, { altIndex = new Map(), limits = {} } = {}) {
  const alt = occurrence.alt;
  const hasAlt = alt !== null && alt !== undefined;
  const altText = hasAlt ? cleanText(alt, 500) : '';
  const kind = imageKind(occurrence);
  const isDecorative = kind === 'decorative';
  const isInformative = kind === 'informative';
  const resolution = occurrence.resolution || { kind: 'invalid' };
  const file = occurrence.file;
  const oversize = Number(limits.oversizeBytes) > 0 ? Number(limits.oversizeBytes) : 300 * 1024;
  const assessments = [];

  /* 1 — alt present at all. */
  if (!hasAlt) {
    assessments.push(check('alt_missing', 'problem',
      'The <img> has no alt attribute, so a screen reader has nothing to announce.',
      { src: occurrence.src, role: occurrence.role }));
  } else {
    assessments.push(check('alt_missing', 'ok', 'The alt attribute is present.', { alt: altText }));
  }

  /* 2 — empty alt: correct for a decorative image, a problem for anything else. */
  if (!hasAlt) {
    assessments.push(check('alt_empty', 'not-applicable', 'There is no alt attribute at all (see alt_missing).', {}));
  } else if (altText === '') {
    assessments.push(isDecorative
      ? check('alt_empty', 'not-applicable',
        'Empty alt on a decorative image (role="presentation" or aria-hidden="true"): this is the correct markup.',
        { decorative: true, role: occurrence.role, ariaHidden: occurrence.ariaHidden || null })
      : check('alt_empty', 'problem',
        'Empty alt on an image nothing marks as decorative — a screen reader skips it as if it were decoration.',
        { decorative: false, role: occurrence.role }));
  } else {
    assessments.push(check('alt_empty', 'ok', 'The alt is not empty.', { alt: altText }));
  }

  /* 3 — alt length, only meaningful for real text. */
  if (!isInformative) {
    assessments.push(check('alt_length', 'not-applicable', 'No descriptive alt text to measure.', {}));
  } else {
    const length = [...altText].length;
    if (length < ALT_MIN_CHARS) {
      assessments.push(check('alt_length', 'problem',
        'Alt text shorter than ' + ALT_MIN_CHARS + ' characters does not describe the image.',
        { length, min: ALT_MIN_CHARS }));
    } else if (length > ALT_MAX_CHARS) {
      assessments.push(check('alt_length', 'problem',
        'Alt text longer than ' + ALT_MAX_CHARS + ' characters: it reads as a paragraph, not an alternative.',
        { length, max: ALT_MAX_CHARS }));
    } else {
      assessments.push(check('alt_length', 'ok', 'Alt length is within the useful range.', { length, min: ALT_MIN_CHARS, max: ALT_MAX_CHARS }));
    }
  }

  /* 4 — the same alt on more than one image across the site. */
  if (!isInformative) {
    assessments.push(check('alt_duplicate', 'not-applicable', 'No alt text to compare.', {}));
  } else {
    const group = altIndex.get(normaliseAlt(altText)) || [];
    const others = group.filter((other) => other.key !== occurrence.key);
    if (others.length) {
      assessments.push(check('alt_duplicate', 'problem',
        'The same alt text is used by ' + (others.length + 1) + ' images on this website.',
        {
          alt: altText, count: others.length + 1,
          others: others.slice(0, 10).map((other) => ({ pageUrl: other.pageUrl, src: other.src })),
        }));
    } else {
      assessments.push(check('alt_duplicate', 'ok', 'This alt text is unique on the website.', { alt: altText }));
    }
  }

  /* 5 — a generic alt ("image", "photo", "صورة"). */
  if (!isInformative) {
    assessments.push(check('alt_generic', 'not-applicable', 'No alt text to judge.', {}));
  } else {
    const normalised = normaliseAlt(altText);
    const filenameStem = normaliseAlt(stemOf(String(occurrence.src).split('/').pop() || ''));
    const generic = GENERIC_ALTS.includes(normalised)
      || (filenameStem && normalised === filenameStem)
      || (normalised.split(' ').length <= GENERIC_ALT_MAX_TOKENS && /^(?:image|photo|pic|img|صورة|صوره)[\s\d-]*$/u.test(normalised));
    assessments.push(generic
      ? check('alt_generic', 'problem',
        'The alt is a placeholder word, not a description of this image.',
        { alt: altText, matched: normalised === filenameStem ? 'same_as_filename' : 'generic_word' })
      : check('alt_generic', 'ok', 'The alt is not a placeholder.', { alt: altText }));
  }

  /* 6 — keyphrase stuffing. */
  const keyphrase = String(occurrence.keyphrase || '').trim();
  if (!isInformative) {
    assessments.push(check('alt_stuffing', 'not-applicable', 'No alt text to test for stuffing.', {}));
  } else if (!keyphrase) {
    assessments.push(check('alt_stuffing', 'unknown',
      'The page has no stored keyphrase, so its alt text cannot be tested for stuffing.', { alt: altText }));
  } else {
    const phraseCount = countPhrase(altText, keyphrase);
    const repeated = repeatedTokenCount(altText);
    if (phraseCount >= 2) {
      assessments.push(check('alt_stuffing', 'problem',
        'The keyphrase appears ' + phraseCount + ' times in one alt attribute.',
        { keyphrase, count: phraseCount, alt: altText }));
    } else if (repeated.count >= 4) {
      assessments.push(check('alt_stuffing', 'problem',
        'One word is repeated ' + repeated.count + ' times in the alt text.',
        { token: repeated.token, count: repeated.count, alt: altText }));
    } else {
      assessments.push(check('alt_stuffing', 'ok', 'The keyphrase is not repeated in the alt.', { keyphrase, count: phraseCount }));
    }
  }

  /* 7 — the file name. */
  if (resolution.kind === 'data') {
    assessments.push(check('filename', 'not-applicable', 'An inline data: image has no file name.', {}));
  } else if (resolution.kind === 'invalid') {
    assessments.push(check('filename', 'not-applicable', 'There is no usable reference to name.', {}));
  } else {
    const verdict = filenameVerdict(occurrence.src);
    assessments.push(verdict.ok
      ? check('filename', 'ok', 'The file name describes the image.', { stem: verdict.stem })
      : check('filename', 'problem', 'The file name is a serial number or placeholder, not a description.',
        { stem: verdict.stem, reason: verdict.reason, src: occurrence.src }));
  }

  /* 8 — is the reference usable at all? Never fetches: a remote URL is reported, not requested. */
  if (resolution.kind === 'data') {
    assessments.push(check('reference', 'not-applicable', 'The image is inline (data: URI); nothing is served.', {}));
  } else if (resolution.kind === 'invalid') {
    assessments.push(check('reference', 'problem', 'The reference is unusable: ' + (resolution.reason || 'invalid'),
      { reason: resolution.reason || 'invalid', src: occurrence.src }));
  } else if (resolution.kind === 'remote') {
    assessments.push(check('reference', 'unknown',
      'The image is served from another host (' + (resolution.host || 'unknown') + '); this product does not fetch it, so its bytes and dimensions are unknown.',
      { host: resolution.host || null, reason: 'remote_not_fetched', src: occurrence.src }));
  } else if (occurrence.missingFile) {
    assessments.push(check('reference', 'problem',
      'No file exists at that path inside the website root.',
      { rel: resolution.rel, src: occurrence.src }));
  } else if (!file) {
    assessments.push(check('reference', 'unknown',
      'The file exists but could not be read as an image.',
      { rel: resolution.rel || null, src: occurrence.src }));
  } else {
    assessments.push(check('reference', 'ok', 'The reference resolves to a real file inside the website root.',
      { rel: file.rel, bytes: file.bytes, format: file.format }));
  }

  /* 9 — explicit width/height attributes (the layout-shift check). */
  const width = dimensionOf(occurrence.widthAttr);
  const height = dimensionOf(occurrence.heightAttr);
  const missing = [];
  if (width.state === 'absent') missing.push('width');
  if (height.state === 'absent') missing.push('height');
  const notPx = [width.state === 'not_px' ? 'width' : null, height.state === 'not_px' ? 'height' : null].filter(Boolean);
  if (missing.length) {
    assessments.push(check('dimensions', 'problem',
      'The <img> declares no ' + missing.join(' or ') + ' attribute, so the browser cannot reserve space for it.',
      { missing, widthAttr: occurrence.widthAttr, heightAttr: occurrence.heightAttr, intrinsic: file ? { width: file.width, height: file.height } : null }));
  } else if (notPx.length) {
    assessments.push(check('dimensions', 'problem',
      'The ' + notPx.join(' and ') + ' attribute is not a pixel number, so it cannot reserve space.',
      { notPx, widthAttr: occurrence.widthAttr, heightAttr: occurrence.heightAttr }));
  } else {
    assessments.push(check('dimensions', 'ok', 'Both dimensions are declared in pixels.',
      { width: width.value, height: height.value, intrinsic: file ? { width: file.width, height: file.height } : null }));
  }

  /* 10 — real bytes, from a local file only. */
  if (resolution.kind === 'remote') {
    assessments.push(check('size', 'unknown', 'The file is remote and is not fetched, so its weight is unknown.',
      { reason: 'remote_not_fetched' }));
  } else if (resolution.kind !== 'local' || !file) {
    assessments.push(check('size', 'unknown', 'There is no readable local file to weigh.',
      { reason: resolution.kind === 'data' ? 'inline_data_uri' : 'no_file' }));
  } else {
    assessments.push(file.bytes > oversize
      ? check('size', 'problem',
        'The file is ' + Math.round(file.bytes / 1024) + ' KB, over the ' + Math.round(oversize / 1024) + ' KB budget.',
        { bytes: file.bytes, threshold: oversize, format: file.format })
      : check('size', 'ok', 'The file weight is within budget.', { bytes: file.bytes, threshold: oversize, format: file.format }));
  }

  /* 11 — the decorative/informative decision itself, reported rather than warned about. */
  if (isDecorative) {
    assessments.push(check('decorative', 'not-applicable',
      'Decorative image: an empty alt is allowed, and no description is expected.',
      { role: occurrence.role, alt: altText }));
  } else if (isInformative) {
    assessments.push(check('decorative', 'ok', 'Informative image with descriptive alt text.', { alt: altText }));
  } else {
    assessments.push(check('decorative', 'unknown',
      'Nothing in the markup says whether this image is decorative, so an empty alt cannot be excused.',
      { role: occurrence.role, alt: hasAlt ? altText : null }));
  }

  assessments.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const severityRank = assessments.reduce((max, one) => Math.max(max, one.rank), 0);
  const severity = severityRank === 3 ? 'problem' : severityRank === 2 ? 'unknown' : severityRank === 1 ? 'ok' : 'not-applicable';
  const counts = { problem: 0, unknown: 0, ok: 0, 'not-applicable': 0 };
  for (const one of assessments) counts[one.state]++;
  return { assessments, severity, severityRank, kind, counts };
}

/**
 * Assess every occurrence of a website, with the site-wide alt index built once.
 * @returns {{ occurrences: object[], totals: object, assessmentIds: string[] }}
 */
export function assessSite(occurrences = [], { limits = {} } = {}) {
  const altIndex = new Map();
  for (const occurrence of occurrences) {
    if (occurrence.alt === null || occurrence.alt === undefined) continue;
    const key = normaliseAlt(occurrence.alt);
    if (!key) continue;
    if (!altIndex.has(key)) altIndex.set(key, []);
    altIndex.get(key).push(occurrence);
  }
  const assessed = occurrences.map((occurrence) => Object.assign({}, occurrence, assessOccurrence(occurrence, { altIndex, limits })));

  const totals = { problem: 0, unknown: 0, ok: 0, 'not-applicable': 0, byAssessment: {}, kind: { decorative: 0, informative: 0, undetermined: 0 } };
  for (const row of assessed) {
    totals[row.severity]++;
    totals.kind[row.kind]++;
    for (const one of row.assessments) {
      if (!totals.byAssessment[one.id]) totals.byAssessment[one.id] = { problem: 0, unknown: 0, ok: 0, 'not-applicable': 0 };
      totals.byAssessment[one.id][one.state]++;
    }
  }
  const assessmentIds = [...new Set(assessed.flatMap((row) => row.assessments.map((one) => one.id)))].sort();
  return { occurrences: assessed, totals, assessmentIds };
}

export default { assessOccurrence, assessSite, normaliseAlt, countPhrase, filenameVerdict, imageKind, GENERIC_ALTS, SEVERITY_RANK, ALT_MIN_CHARS, ALT_MAX_CHARS };
