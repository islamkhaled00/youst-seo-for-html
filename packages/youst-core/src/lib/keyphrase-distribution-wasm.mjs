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

let instancePromise = null;

/** Load the prebuilt artifact once per process. No compiler needed at runtime. */
export async function loadDistributionWasm(file = null) {
  if (!file && instancePromise) return instancePromise;
  const wasmPath = file || path.join(process.cwd(), 'rust/keyphrase-distribution-rs/dist/youst_keyphrase_distribution.wasm');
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
