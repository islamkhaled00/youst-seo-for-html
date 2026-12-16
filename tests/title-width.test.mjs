import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadWidths, widthOf, verdict, charBudget, MAX_TITLE_PX } from '../lib/title-width.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const site = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-tw-'));
fs.mkdirSync(path.join(site, 'rankmadar-data'), { recursive: true });
fs.writeFileSync(path.join(site, 'rankmadar-data', 'title-width.json'), JSON.stringify({
  at: '2026-01-01T00:00:00Z', font: '20px Arial', max: 600,
  pages: {
    '/factories/a/': { px: 420, chars: 48, title: 'short' },
    '/factories/b/': { px: 612, chars: 66, title: 'long' },
    '/factories/c/': { px: 590, chars: 60, title: 'near' },
  },
}));

ok('loadWidths reads the map written by the CLI', () => {
  const st = loadWidths(site);
  assert.equal(st.max, 600);
  assert.equal(Object.keys(st.pages).length, 3);
  assert.equal(st.at, '2026-01-01T00:00:00Z');
});

ok('missing site map degrades to "unmeasured", never to "fits"', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rankmadar-tw0-'));
  const st = loadWidths(empty);
  const w = widthOf(st, '/factories/x/');
  assert.equal(w.measured, false);
  assert.equal(w.px, null);
  assert.equal(verdict(null).level, 'unmeasured');
});

ok('widthOf matches trailing-slash variants', () => {
  const st = loadWidths(site);
  assert.equal(widthOf(st, '/factories/a/').px, 420);
  assert.equal(widthOf(st, '/factories/a').px, 420);
});

ok('verdict classifies over / near / ok exactly at the limits', () => {
  assert.equal(verdict(601).level, 'over');
  assert.equal(verdict(600).level, 'near');
  assert.equal(verdict(590).level, 'near');
  assert.equal(verdict(557).level, 'ok');
  assert.equal(MAX_TITLE_PX, 600);
});

ok('charBudget shrinks proportionally to the measured width', () => {
  // 66 chars rendered at 612px → ~9.27px per char → 600px fits ~64, minus one for safety
  assert.equal(charBudget(612, 66), 63);
  assert.equal(charBudget(1200, 60), 29);
  assert.equal(charBudget(null, 60), null);
  assert.ok(charBudget(600, 60) >= 25);
});

console.log('\nALL ' + n + ' CHECKS PASSED');
