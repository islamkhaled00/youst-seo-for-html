#!/usr/bin/env node
/**
 * Recompute the parity statistics from the matrix itself.
 *
 * The table in docs/PARITY.md is the single source of truth; the "الإحصاء" block
 * used to be typed by hand and drifted. This script parses every row, counts the
 * statuses, separates Yoast parity from platform/infrastructure rows, and
 * rewrites the summary block in place.
 *
 * Usage: node scripts/parity-stats.mjs [--check]
 *   --check → exit 1 if the file is out of date (for CI)
 */
import fs from 'node:fs';

const FILE = new URL('../docs/PARITY.md', import.meta.url);
const md = fs.readFileSync(FILE, 'utf8');

const rows = [...md.matchAll(/^\|\s*(\d+)\s*\|([^|]+)\|([^|]+)\|([^|]*)\|/gm)].map((m) => ({
  id: Number(m[1]),
  feature: m[2].trim(),
  status: m[3].trim(),
  evidence: m[4].trim(),
}));

const groups = { yoast: [], platform: [], infrastructure: [] };
for (const r of rows) {
  if (r.id <= 36) groups.yoast.push(r);
  else if (r.id <= 39) groups.platform.push(r);
  else groups.infrastructure.push(r);
}

const count = (list) => list.reduce((a, r) => {
  for (const [k, s] of [['ok', '✅'], ['partial', '🟡'], ['missing', '❌'], ['unverified', '❓']]) if (r.status.includes(s)) a[k]++;
  return a;
}, { ok: 0, partial: 0, missing: 0, unverified: 0 });

const total = count(rows);
const y = count(groups.yoast);
const p = count(groups.platform);
const i = count(groups.infrastructure);

const bad = rows.filter((r) => !/[✅🟡❌❓]/.test(r.status));
if (bad.length) {
  console.error('rows without a recognised status:', bad.map((r) => r.id).join(', '));
  process.exit(2);
}

const block = `## الإحصاء

\`\`\`
لوحة القيادة (تُولَّد من المصفوفة بـ scripts/parity-stats.mjs)
────────────────────────────────────────────────────────────
كل الصفوف (${rows.length})        ✅ ${total.ok}   🟡 ${total.partial}   ❌ ${total.missing}   ❓ ${total.unverified}
تكافؤ Yoast (1-36)               ✅ ${y.ok}   🟡 ${y.partial}   ❌ ${y.missing}   ❓ ${y.unverified}
المنصة (37-39)                   ✅ ${p.ok}   🟡 ${p.partial}   ❌ ${p.missing}   ❓ ${p.unverified}
البنية التحتية (40+)             ✅ ${i.ok}   🟡 ${i.partial}   ❌ ${i.missing}   ❓ ${i.unverified}
────────────────────────────────────────────────────────────
نسبة إنجاز تكافؤ Yoast          ${pct(y)}%
نسبة إنجاز المنصة               ${pct(p)}%
\`\`\`

**تعريفات:** ✅ مُتحقَّق بتشغيل فعلي · 🟡 جزئي · ❌ غير منفّذ · ❓ منفّذ بلا تحقق.
**ملاحظة:** هذه إحصاءات داخلية، وليست ادعاء «تكافؤ كامل» أو شهادة OWASP.

**ملاحظة صدق:** «التكافؤ الكامل مع Yoast» **لم يتحقق** — هذه المصفوفة تقول الحقيقة:
محرك التحليل والوسوم والبيانات المهيكلة والزحف ✅ · المنصة والتخزين والمصادقة والمحولات جزئي/❌.
`;

function pct(g) { return Math.round((g.ok / (g.ok + g.partial + g.missing + g.unverified)) * 100); }

const start = md.indexOf('## الإحصاء');
if (start < 0) { console.error('section "## الإحصاء" not found'); process.exit(2); }
const updated = md.slice(0, start) + block;

if (process.argv.includes('--check')) {
  if (updated !== md) { console.error('PARITY.md statistics are stale — run: node scripts/parity-stats.mjs'); process.exit(1); }
  console.log('parity statistics consistent:', JSON.stringify({ total, yoast: y, platform: p, infra: i }));
  process.exit(0);
}

fs.writeFileSync(FILE, updated);
console.log('rewritten:', JSON.stringify({ total, yoast: y, platform: p, infra: i }));
