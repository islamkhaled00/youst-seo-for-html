/**
 * Keyphrase distribution from the independent Rust engine.
 *
 * This module is the boundary between the product and the Rust component: it loads the artifact,
 * calls one of its exported entry points, and returns the rows in the product's own shape. There is
 * no post-processing of a second engine's result any more — the legacy analyser it used to patch
 * was removed with `yoastseo`, so these functions take the analysis inputs, not a finished result.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The artefact names this loader accepts. Deliberately local: the analysis engine must not depend on
// the compatibility package, and a package that ships wasm must resolve its own file first.
const WASM_ARTIFACT = 'rankmadar_keyphrase_distribution.wasm';
const WASM_ARTIFACT_LEGACY = 'youst_keyphrase_distribution.wasm';

let instancePromise = null;

/** Load the prebuilt artifact once per process. No compiler needed at runtime. */
export async function loadDistributionWasm(file = null) {
  if (!file && instancePromise) return instancePromise;
  // Packaged path first: the artifact ships inside @rankmadar/core/wasm, so an installed package must
  // never depend on the development workspace. The repository path stays as a dev fallback.
  // The pre-rename file name is still accepted: a package built before this rename carries
  // `youst_keyphrase_distribution.wasm` and must keep loading.
  const wasmPath = file || [
    path.resolve(HERE, '../../wasm/' + WASM_ARTIFACT),
    path.join(process.cwd(), 'rust/rankmadar-keyphrase-distribution/dist/' + WASM_ARTIFACT),
    path.resolve(HERE, '../../wasm/' + WASM_ARTIFACT_LEGACY),
    path.join(process.cwd(), 'rust/rankmadar-keyphrase-distribution/dist/' + WASM_ARTIFACT_LEGACY),
  ].find((candidate) => fs.existsSync(candidate)) || path.resolve(HERE, '../../wasm/' + WASM_ARTIFACT);
  if (!fs.existsSync(wasmPath)) throw Object.assign(new Error('wasm artifact not built: ' + wasmPath), { code: 'ENOWASM' });
  const bytes = fs.readFileSync(wasmPath);
  const load = WebAssembly.instantiate(bytes, {}).then(({ instance }) => instance);
  if (!file) instancePromise = load;
  return load;
}

/** Call the component. Returns the assessment in the product's own shape. */
export function assessDistribution(instance, { text, keyphrase, lang = 'en' }) {
  const api = instance.exports;
  // The exported C symbols are the component's ABI. The shipped artifact exports `youst_*`; a
  // rebuilt artifact exports `rankmadar_*`. Both are accepted so either artifact loads.
  const alloc = api.rankmadar_alloc || api.youst_alloc;
  const assess = api.rankmadar_assess || api.youst_assess;
  const free = api.rankmadar_free || api.youst_free;
  const payload = Buffer.from([text || '', keyphrase || '', lang].join('\u0000'), 'utf8');
  const inPtr = alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  const outPtr = assess(inPtr, payload.length);
  const view = new DataView(api.memory.buffer);
  const len = view.getUint32(outPtr, true);
  const body = Buffer.from(new Uint8Array(api.memory.buffer, outPtr + 4, len)).toString('utf8');
  free(outPtr, 4 + len);
  free(inPtr, payload.length);
  const [state, score, regionsWithHit, regionsTotal, busiestShare, hits, words, recommendation] = body.split('\u0000');
  return {
    engine: 'rust-wasm',
    state,
    applicable: state !== 'not_applicable',
    score: Number(score),
    regionsWithHit: Number(regionsWithHit),
    regionsTotal: Number(regionsTotal),
    busiestShare: Number(busiestShare),
    hits: Number(hits),
    words: Number(words),
    recommendation,
  };
}

/**
 * The keyphrase feature group in one call: every keyphrase, every check, one batched pass.
 *
 * `keyphrases` is `[{ phrase, synonyms: [] }]`. Rows come back in input order; a repeated keyphrase
 * (or one reached through a synonym) is reported with state `duplicate` instead of being counted
 * twice, and per-keyphrase rows never enter the aggregate score.
 */
export function assessKeyphrases(instance, { text = '', title = '', description = '', headings = '', slug = '', alt = '', lang = 'en', keyphrases = [] }, file) {
  const api = instance.exports;
  if (typeof api.youst_keyphrases !== 'function') {
    throw Object.assign(new Error('artifact lacks youst_keyphrases — rebuild the wasm'), { code: 'EOLDWASM' });
  }
  const fields = [text, title, description, headings, slug, alt, lang];
  for (const kp of keyphrases) {
    fields.push(kp.phrase || '', (kp.synonyms || []).join('|'));
  }
  const payload = Buffer.from(fields.join('\u0000'), 'utf8');
  const inPtr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  const outPtr = api.youst_keyphrases(inPtr, payload.length);
  if (!outPtr) { api.youst_free(inPtr, payload.length); return []; }
  const len = new DataView(api.memory.buffer).getUint32(outPtr, true);
  const body = Buffer.from(new Uint8Array(api.memory.buffer, outPtr + 4, len)).toString('utf8');
  api.youst_free(outPtr, 4 + len);
  api.youst_free(inPtr, payload.length);
  if (!body) return [];
  return body.split('\n').map((line) => {
    const [phrase, state, score, hits, density, inTitle, inDescription, inIntroduction, inHeadings, inSlug, inAlt, length, recommendation] = line.split('\t');
    return {
      phrase, state, score: Number(score), hits: Number(hits), density: Number(density),
      inTitle: inTitle === '1', inDescription: inDescription === '1', inIntroduction: inIntroduction === '1',
      inHeadings: inHeadings === '1', inSlug: inSlug === '1', inAlt: inAlt === '1',
      length: length, recommendation,
    };
  });
}

/**
 * Metadata, structure, image, link and readability assessments for one page.
 *
 * Site-wide checks come back with state `needs_site` — the component refuses to guess duplicate
 * titles or broken links from a single page.
 */
export function assessContent(instance, { text = '', title = '', description = '', headings = [], alts, anchors, anchorHosts = [], lang = 'en', keyphrase = '' } = {}) {
  const api = instance.exports;
  if (typeof api.youst_content !== 'function') {
    throw Object.assign(new Error('artifact lacks youst_content — rebuild the wasm'), { code: 'EOLDWASM' });
  }
  // undefined means "the caller has no inventory", which is not the same as an empty page.
  const list = (xs) => xs === undefined ? '\u0002' : xs.map((x) => String(x).replace(/[\u0000\u0001\u0002]/g, ' ')).join('\u0001');
  const fields = [text, title, description, list(headings), list(alts), list(anchors), list(anchorHosts), lang, keyphrase];
  const payload = Buffer.from(fields.join('\u0000'), 'utf8');
  const inPtr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  const outPtr = api.youst_content(inPtr, payload.length);
  api.youst_free(inPtr, payload.length);
  if (!outPtr) return [];
  const len = new DataView(api.memory.buffer).getUint32(outPtr, true);
  const body = Buffer.from(new Uint8Array(api.memory.buffer, outPtr + 4, len)).toString('utf8');
  api.youst_free(outPtr, 4 + len);
  if (!body) return [];
  return body.split('\n').map((line) => {
    const [id, state, score, detail, recommendation] = line.split('\t');
    return { id, state, score: Number(score), detail, recommendation, engine: 'rust-wasm' };
  });
}

/**
 * The independent scoring contract.
 *
 * `contributions` is `[{ id, category, score, state }]`. Returns `{ seo, readability }` with
 * `{ score, state, counted, excluded }`; `score` is null when nothing applicable was supplied, which
 * callers must present as unavailable rather than as a pass.
 */
export function scoreAssessments(instance, contributions = [], lang = 'en') {
  const api = instance.exports;
  if (typeof api.youst_score !== 'function') {
    throw Object.assign(new Error('artifact lacks youst_score — rebuild the wasm'), { code: 'EOLDWASM' });
  }
  const fields = [lang, ...contributions.map((c) => `${c.id}\t${c.category || 'seo'}\t${c.score}\t${c.state || 'good'}`)];
  const payload = Buffer.from(fields.join('\u0000'), 'utf8');
  const inPtr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  const outPtr = api.youst_score(inPtr, payload.length);
  api.youst_free(inPtr, payload.length);
  if (!outPtr) return { seo: { score: null, state: 'unavailable', counted: [], excluded: [] }, readability: { score: null, state: 'unavailable', counted: [], excluded: [] } };
  const len = new DataView(api.memory.buffer).getUint32(outPtr, true);
  const body = Buffer.from(new Uint8Array(api.memory.buffer, outPtr + 4, len)).toString('utf8');
  api.youst_free(outPtr, 4 + len);
  const out = {};
  for (const line of body.split('\n').filter(Boolean)) {
    const [category, value, state, counted, excluded] = line.split('\t');
    out[category] = {
      score: value === '-' ? null : Number(value),
      state,
      counted: counted ? counted.split(',') : [],
      excluded: excluded ? excluded.split(',') : [],
    };
  }
  return out;
}
