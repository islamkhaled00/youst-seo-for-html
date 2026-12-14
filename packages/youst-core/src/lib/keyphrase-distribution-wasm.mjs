/**
 * Keyphrase distribution from the independent Rust engine.
 *
 * This is the integration seam: the analyser produces its usual result, and this module
 * replaces the legacy distribution flag with the value computed by the Rust/WASM component.
 * It is deliberately a post-processing step so the legacy result can still be produced while
 * the migration is verified — one flag decides which value the product shows, never both.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

let instancePromise = null;

/** Load the prebuilt artifact once per process. No compiler needed at runtime. */
export async function loadDistributionWasm(file = null) {
  if (!file && instancePromise) return instancePromise;
  // Packaged path first: the artifact ships inside @youst/core/wasm, so an installed package must
  // never depend on the development workspace. The repository path stays as a dev fallback.
  const wasmPath = file || [
    path.resolve(HERE, '../../wasm/youst_keyphrase_distribution.wasm'),
    path.join(process.cwd(), 'rust/keyphrase-distribution-rs/dist/youst_keyphrase_distribution.wasm'),
  ].find((candidate) => fs.existsSync(candidate)) || path.resolve(HERE, '../../wasm/youst_keyphrase_distribution.wasm');
  if (!fs.existsSync(wasmPath)) throw Object.assign(new Error('wasm artifact not built: ' + wasmPath), { code: 'ENOWASM' });
  const bytes = fs.readFileSync(wasmPath);
  const load = WebAssembly.instantiate(bytes, {}).then(({ instance }) => instance);
  if (!file) instancePromise = load;
  return load;
}

/** Call the component. Returns the assessment in the product's own shape. */
export function assessDistribution(instance, { text, keyphrase, lang = 'en' }) {
  const api = instance.exports;
  const payload = Buffer.from([text || '', keyphrase || '', lang].join('\u0000'), 'utf8');
  const inPtr = api.youst_alloc(payload.length);
  new Uint8Array(api.memory.buffer, inPtr, payload.length).set(payload);
  const outPtr = api.youst_assess(inPtr, payload.length);
  const view = new DataView(api.memory.buffer);
  const len = view.getUint32(outPtr, true);
  const body = Buffer.from(new Uint8Array(api.memory.buffer, outPtr + 4, len)).toString('utf8');
  api.youst_free(outPtr, 4 + len);
  api.youst_free(inPtr, payload.length);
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
 * Attach the independent assessment to an analyser result and switch the legacy flag off so the
 * UI cannot show two verdicts for one check.
 */
export function attachDistribution(result, assessment) {
  if (!result || !assessment) return result;
  result.distribution = assessment;
  // `premium.keyphraseDistribution` means "the feature is available and produced a verdict",
  // not "the legacy assessment ran". The verdict itself lives in `result.distribution`, so the
  // editor shows one answer without the flag having to lie about availability.
  result.premium = Object.assign({}, result.premium, {
    keyphraseDistribution: true,
    keyphraseDistributionSource: assessment.engine,
    keyphraseDistributionApplicable: assessment.applicable,
  });
  return result;
}

/**
 * Scoring: exactly one distribution contribution, and none when the assessment does not apply.
 *
 * The engine aggregates its own checks before this module runs, so the legacy verdict would keep
 * its weight and the Rust verdict would carry none. This removes the legacy check, then adds the
 * Rust score only when it is applicable — so a not-applicable assessment is out of the denominator
 * instead of dragging the aggregate down.
 */
export function rescoreWithDistribution(out, aggregate, assessment) {
  if (!out || !out.seo) return out;
  for (const key of Object.keys(out.seo)) {
    const c = out.seo[key];
    if (c && (c.id === 'keyphraseDistribution' || c.assessment === 'keyphraseDistribution')) delete out.seo[key];
  }
  const remaining = Object.values(out.seo).filter((c) => c && Number.isFinite(c.score));
  const contributors = assessment && assessment.applicable
    ? [...remaining, { score: assessment.score, rating: assessment.state === 'even' ? 'good' : 'ok' }]
    : remaining;
  if (contributors.length) out.scores = Object.assign({}, out.scores, { seo: aggregate(contributors) });
  return out;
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
