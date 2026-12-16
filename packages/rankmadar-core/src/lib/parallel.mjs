/**
 * Scan N pages in parallel — one worker per core slice.
 *
 * The serial scan is I/O + regex bound; four workers cut a cold run roughly in
 * proportion to the core count (measured, not assumed — see `--jobs`).
 */
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const WORKER = fileURLToPath(new URL('./scan-worker.mjs', import.meta.url));

export function scanParallel(site, files, map, opts = {}, jobs = 4) {
  const n = Math.max(1, Math.min(Number(jobs) || 4, 16));
  const size = Math.ceil(files.length / n);
  const slices = [];
  for (let i = 0; i < n; i++) {
    const part = files.slice(i * size, (i + 1) * size);
    if (part.length) slices.push(part);
  }

  return Promise.all(slices.map((slice) => new Promise((resolve, reject) => {
    const w = new Worker(WORKER);
    const timer = setTimeout(() => { w.terminate(); reject(new Error('worker timeout')); }, 10 * 60 * 1000);
    w.once('message', (rows) => { clearTimeout(timer); w.terminate(); resolve(rows); });
    w.once('error', (e) => { clearTimeout(timer); reject(e); });
    w.postMessage({ site, files: slice, map, opts });
  }))).then((chunks) => chunks.flat());
}

export default { scanParallel };
