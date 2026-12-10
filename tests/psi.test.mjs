import assert from 'node:assert/strict';
import { parseCrux, gradeCwv, THRESHOLDS } from '../lib/psi.mjs';

let n = 0; const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const sample = {
  record: {
    key: { origin: 'https://example.test' },
    collectionPeriod: { firstDate: { year: 2026, month: 1, day: 1 }, lastDate: { year: 2026, month: 1, day: 28 } },
    metrics: {
      largest_contentful_paint: { percentiles: { p75: 2400 }, distribution: [0.8, 0.12, 0.08] },
      cumulative_layout_shift: { percentiles: { p75: 0.21 }, distribution: [0.55, 0.2, 0.25] },
      interaction_to_next_paint: { percentiles: { p75: 120 }, distribution: [0.9, 0.05, 0.05] },
    },
  },
};

ok('CrUX percentiles and distribution are parsed into percentages', () => {
  const r = parseCrux(sample);
  assert.equal(r.metrics.largest_contentful_paint.p75, 2400);
  assert.equal(r.metrics.largest_contentful_paint.good, 80);
  assert.equal(r.metrics.cumulative_layout_shift.poor, 25);
  assert.equal(r.kind, 'origin');
});

ok('Google thresholds: good / needs-improvement / poor', () => {
  assert.equal(gradeCwv('LCP', 2400), 'good');
  assert.equal(gradeCwv('LCP', 2500), 'good');
  assert.equal(gradeCwv('LCP', 3000), 'needs-improvement');
  assert.equal(gradeCwv('LCP', 5000), 'poor');
  assert.equal(gradeCwv('CLS', 0.05), 'good');
  assert.equal(gradeCwv('CLS', 0.21), 'poor');
  assert.equal(gradeCwv('INP', 150), 'good');
  assert.equal(gradeCwv('INP', 260), 'needs-improvement');
});

ok('each metric carries its own rating in the parsed record', () => {
  const r = parseCrux(sample);
  assert.equal(r.metrics.largest_contentful_paint.rating, 'good');
  assert.equal(r.metrics.cumulative_layout_shift.rating, 'poor');
  assert.equal(r.metrics.interaction_to_next_paint.rating, 'good');
});

ok('unknown metric or missing p75 is reported as unknown, never as good', () => {
  assert.equal(gradeCwv('XYZ', 10), 'unknown');
  assert.equal(gradeCwv('LCP', null), 'unknown');
  const r = parseCrux({ record: { metrics: { foo: {} } } });
  assert.equal(r.metrics.foo.rating, 'unknown');
  assert.equal(r.metrics.foo.p75, null);
});

ok('thresholds match Google published values', () => {
  assert.deepEqual(THRESHOLDS, { LCP: 2500, CLS: 0.1, INP: 200, FCP: 1800, TTFB: 800 });
});

console.log('\nALL ' + n + ' CHECKS PASSED');
