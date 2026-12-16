/**
 * Express/Node adapter — injects the resolved tags into the HTML that is actually served.
 *
 * Order matters: the resolver decides, `setHead` (the same writer `rankmadar apply` uses)
 * writes. If anything fails, the original HTML is served untouched and the failure is
 * reported — a metadata problem must never take the page down.
 */
import { setHead, valuesFromResolved, h1Of, firstSentence } from '@rankmadar/cli/head';
import { assertAdapter, CONTRACT_VERSION } from './contract.mjs';

export function injectResolved(html, resolved, states = {}) {
  if (!resolved) return html;
  const out = setHead(html, valuesFromResolved(resolved), states);
  if (out.error) return html;           // never half-write a document
  return out.html;
}

/** Express middleware: rewrite the response body on the way out. */
export function expressMetadata({ source, apply = null, onError = null }) {
  assertAdapter(source, 'metadata source');
  const log = onError || ((e) => console.error('[rankmadar] express adapter:', e && e.message ? e.message : e));
  return async function rankmadarMetadata(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    // Only HTML documents are candidates; everything else passes through untouched.
    const type = String(res.getHeader ? res.getHeader('content-type') || '' : '');
    if (type && !type.includes('text/html')) return next();
    const end = res.end.bind(res);
    const send = res.send ? res.send.bind(res) : null;
    let handled = false;
    const rewrite = (body, cb) => {
      if (handled) return cb(body);
      handled = true;
      if (typeof body !== 'string' || !body.includes('<html')) return cb(body);
      const title = typeof h1Of === 'function' ? h1Of(body) : '';
      const excerpt = typeof firstSentence === 'function' ? firstSentence(body) : '';
      source.resolve({ url: req.path || req.url || '/', generated: { title, description: excerpt } })
        .then((resolved) => cb(apply ? apply(body, resolved) : injectResolved(body, resolved)))
        .catch((e) => { log(e); cb(body); });
    };
    res.end = function (chunk, encoding, cb) {
      if (typeof chunk === 'string') return rewrite(chunk, (b) => end(b, encoding, cb));
      if (Buffer.isBuffer(chunk)) {
        const text = chunk.toString('utf8');
        if (!text.includes('<html')) return end(chunk, encoding, cb);
        return rewrite(text, (b) => end(Buffer.from(b, 'utf8'), encoding, cb));
      }
      return end(chunk, encoding, cb);
    };
    if (send) res.send = function (body) { return rewrite(body, (b) => send(b)); };
    next();
  };
}

/** A framework-free handler for plain node:http. */
export function nodeHandler({ source }) {
  assertAdapter(source, 'metadata source');
  return async function decorate(html, url) {
    const resolved = await source.resolve({ url });
    return injectResolved(html, resolved);
  };
}

export function expressAdapter(opts) {
  const source = opts.source;
  return {
    contract: CONTRACT_VERSION,
    adapter: 'express',
    resolve: (a) => source.resolve(a),
    invalidate: (u) => source.invalidate(u),
    // A revalidation hook needs this: flush AND re-open the store (see contract.mjs).
    reload: (u) => source.reload(u),
    middleware: expressMetadata(opts),
  };
}
