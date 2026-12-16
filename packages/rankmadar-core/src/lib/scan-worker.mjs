/** Worker entry: scan a chunk of pages and post the rows back. */
import { parentPort } from 'node:worker_threads';
import { pageRow } from './page-row.mjs';

parentPort.on('message', (job) => {
  const { site, files, map, opts } = job;
  const rows = [];
  for (const f of files) {
    try { rows.push(pageRow(f, site, map, opts)); } catch { /* unreadable page: skip */ }
  }
  parentPort.postMessage(rows);
});
