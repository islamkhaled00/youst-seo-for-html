#!/usr/bin/env node
/**
 * tools/workflow-check.test.mjs — regression test for the delivery-workflow gate.
 *
 * It builds a throwaway `.hermes` tree in a temp dir, then runs the real
 * `delivery-workflow/scripts/workflow.mjs` against it and asserts BOTH directions:
 *
 *   · a correct plan/status/verdict/audit/verify/ship set advances 1 → 6 and finalizes;
 *   · each deliberately malformed variant is refused, with the specific message.
 *
 * The pair that matters most is the phase-4 auditor discovery: the gate reads
 * `.hermes/plan/STATUS.json` → `units.<id>.role`, NOT `01_plan/units.json`. Both
 * the "role present → pass" and "role removed → 'no auditor unit in the plan'"
 * directions are asserted, so nobody re-derives that by hand again.
 *
 * Usage:
 *   node tools/workflow-check.test.mjs
 *   DELIVERY_WORKFLOW=<path to workflow.mjs> node tools/workflow-check.test.mjs
 *   KEEP=1 node tools/workflow-check.test.mjs        # keep the temp fixtures
 *
 * Exit: 0 all checks passed · 1 a check failed · 2 the gate script was not found
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// ------------------------------------------------------------------ harness
let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (err) {
    failures.push(`${name}\n       ${err.message}`);
    console.log(`FAIL ${name}\n       ${err.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(actual, expected, what) {
  assert(actual === expected, `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ------------------------------------------------------------------ the gate script
function findWorkflowScript() {
  const candidates = [];
  if (process.env.DELIVERY_WORKFLOW) candidates.push(process.env.DELIVERY_WORKFLOW);
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'hermes', 'skills', 'delivery-workflow', 'scripts', 'workflow.mjs'));
  }
  candidates.push(path.join('E:/hermrs bots/skills/delivery-workflow/scripts/workflow.mjs'));
  for (const c of candidates) if (c && fs.existsSync(c)) return c;
  console.error('✗ cannot find delivery-workflow/scripts/workflow.mjs.');
  console.error('  Tried:');
  for (const c of candidates) console.error(`    ${c}`);
  console.error('  Point at it: DELIVERY_WORKFLOW=<path> node tools/workflow-check.test.mjs');
  process.exit(2);
}

const SCRIPT = findWorkflowScript();

/** Run the real gate. Flags are passed before --root so parse() sees them. */
function run(root, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args, '--root', root], { encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/** The reason the gate printed, e.g. "no auditor unit in the plan — add one with role: auditor". */
function reason(out) {
  const m = /(?:✗ fail — phase \d+ \w+: |✗ phase \d+ \(\w+\) cannot advance: )(.+)/.exec(out);
  return m ? m[1].trim() : out.trim().split('\n')[0];
}
function assertPass(res, phase) {
  eq(res.code, 0, `phase ${phase} should pass (${reason(res.out)})`);
  assert(res.out.includes('✓'), `phase ${phase}: expected a ✓ line, got: ${res.out.trim()}`);
}
function assertRefused(res, phase, expected) {
  eq(res.code, 1, `phase ${phase} should refuse, got exit ${res.code}: ${res.out.trim()}`);
  const got = reason(res.out);
  assert(got.includes(expected), `phase ${phase}: refusal should mention ${JSON.stringify(expected)}, got ${JSON.stringify(got)}`);
}

// ------------------------------------------------------------------ fixture
const W = (root, rel, body) => {
  const f = path.join(root, '.hermes', rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
};
const readJson = (root, rel) => JSON.parse(fs.readFileSync(path.join(root, '.hermes', rel), 'utf8'));
const writeJson = (root, rel, value) => W(root, rel, JSON.stringify(value, null, 2) + '\n');

const UNITS = {
  units: [
    { id: 'u1', role: 'implementer', owns: ['src/**'], accept: ['node -e "process.exit(0)"'], skills: [], tools: ['node'] },
    { id: 'aud', role: 'auditor', owns: ['audit/**'], accept: ['node -e "process.exit(0)"'], skills: [], tools: ['node'] },
  ],
};

/**
 * STATUS.json as multi-session-delivery/scripts/init.mjs writes it: every unit entry
 * carries `role`. That field is the one the phase-4 gate reads.
 */
function goodStatus() {
  return {
    schema: 'multi-session-delivery/status@1',
    project: 'gate-fixture',
    base: 'main',
    gate: null,
    units: {
      u1: { id: 'u1', state: 'merged', role: 'implementer', owns: ['src/**'], mergeCommit: 'aaaaaaa' },
      aud: { id: 'aud', state: 'merged', role: 'auditor', owns: ['audit/**'], mergeCommit: 'bbbbbbb' },
    },
  };
}
const AUDIT_CLEAN = '# 04_audit/audit.md\n\nFresh audit of the merged fixture.\n\nverdict: clean\n- node -e "process.exit(0)" → exit 0\n';
const VERIFY_CLEAN = '# Verification\n\n- `node -e "process.exit(0)"` → exit 0\n';
const SHIP = '# Ship decision\n\ndecision: merge\n\nfixture decision\n';

function buildFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-gate-'));
  const init = run(root, 'init', '--project', 'gate-fixture');
  eq(init.code, 0, `init failed: ${init.out.trim()}`);

  // plan.md — init seeds the template, which still says TODO
  W(root, 'workflow/01_plan/plan.md', [
    '# Gate fixture plan', '',
    '## Goal',
    'Prove the delivery gate accepts a correct record set and refuses a malformed one.', '',
    '## Units',
    '- u1 owns src/** and proves it with a node exit-0 command.',
    '- aud owns audit/** and tries to break the merged result.', '',
    '## Order',
    'u1 merges first; the auditor runs only after every implementer is merged.', '',
    '## Gate',
    'No project gate is declared in this fixture, so finalize records "none declared".', '',
    '## Review',
    'Each unit carries its own approve verdict under .hermes/plan/reviews/.',
    'A blocker finding there stops phase 3 before the auditor ever runs.', '',
    '## Audit',
    'The auditor unit is discovered in STATUS.json, not in units.json.',
    'Its verdict line and one recorded exit 0 are what phase 4 reads.', '',
    '## Out of scope',
    'Nothing here touches product code; the whole tree lives in a temp dir.', '',
    'Every path this fixture writes is under the temp root.', '',
  ].join('\n'));
  writeJson(root, 'workflow/01_plan/units.json', UNITS);
  W(root, 'workflow/01_plan/decisions.md', '# Decisions\n\n- the auditor is a separate unit because it must not review its own work\n');

  // build records
  writeJson(root, 'plan/STATUS.json', goodStatus());
  writeJson(root, 'plan/reviews/u1-verdict.json', { unit: 'u1', verdict: 'approve', findings: [] });
  writeJson(root, 'plan/reviews/aud-verdict.json', { unit: 'aud', verdict: 'approve', findings: [] });

  // audit / verify / ship
  W(root, 'workflow/04_audit/audit.md', AUDIT_CLEAN);
  W(root, 'workflow/05_verify/verify.md', VERIFY_CLEAN);
  W(root, 'workflow/06_ship/ship.md', SHIP);
  return root;
}

const roots = [];
console.log(`gate:   ${SCRIPT}`);
console.log(`fixture: building a throwaway .hermes tree in a temp dir\n`);

const root = buildFixture();
roots.push(root);

// ------------------------------------------------------------------ 0. init
check('init writes the six-phase skeleton and a state file', () => {
  const st = readJson(root, 'workflow/WORKFLOW.json');
  eq(st.schema, 'delivery-workflow/state@1', 'WORKFLOW.json schema');
  eq(st.phase, 1, 'initial phase');
  for (const d of ['01_plan', '02_approve', '03_build', '04_audit', '05_verify', '06_ship']) {
    assert(fs.existsSync(path.join(root, '.hermes', 'workflow', d)), `${d}/ should exist`);
  }
});

// ------------------------------------------------------------------ 1. plan
check('phase 1 passes on a real plan + units.json with an auditor', () => {
  assertPass(run(root, 'check', '--phase', '1'), 1);
});

check('phase 1 refuses a units.json with no auditor unit', () => {
  writeJson(root, 'workflow/01_plan/units.json', { units: [UNITS.units[0]] });
  assertRefused(run(root, 'check', '--phase', '1'), 1, 'no auditor unit');
  writeJson(root, 'workflow/01_plan/units.json', UNITS);
});

check('phase 1 refuses a unit with no "accept" commands', () => {
  writeJson(root, 'workflow/01_plan/units.json', {
    units: [UNITS.units[0], { ...UNITS.units[1], accept: [] }],
  });
  assertRefused(run(root, 'check', '--phase', '1'), 1, 'has no "accept" commands');
  writeJson(root, 'workflow/01_plan/units.json', UNITS);
});

check('phase 1 advances to phase 2', () => {
  const r = run(root, 'advance');
  eq(r.code, 0, `advance failed: ${r.out.trim()}`);
  eq(readJson(root, 'workflow/WORKFLOW.json').phase, 2, 'phase after advancing 1');
});

// ------------------------------------------------------------------ 2. approve
check('phase 2 refuses before a named human approves', () => {
  assertRefused(run(root, 'check', '--phase', '2'), 2, 'no approval');
});

check('approve records a hash and phase 2 then passes', () => {
  const a = run(root, 'approve', '--by', 'fixture-owner');
  eq(a.code, 0, `approve failed: ${a.out.trim()}`);
  assertPass(run(root, 'check', '--phase', '2'), 2);
});

check('phase 2 refuses after units.json changes (APPROVAL STALE)', () => {
  const before = fs.readFileSync(path.join(root, '.hermes', 'workflow', '01_plan', 'units.json'), 'utf8');
  writeJson(root, 'workflow/01_plan/units.json', {
    units: [UNITS.units[0], { ...UNITS.units[1], notes: 'added after the approval' }],
  });
  try {
    assertRefused(run(root, 'check', '--phase', '2'), 2, 'APPROVAL STALE');
  } finally {
    fs.writeFileSync(path.join(root, '.hermes', 'workflow', '01_plan', 'units.json'), before);
  }
});

check('phase 2 advances to phase 3', () => {
  const r = run(root, 'advance');
  eq(r.code, 0, `advance failed: ${r.out.trim()}`);
  eq(readJson(root, 'workflow/WORKFLOW.json').phase, 3, 'phase after advancing 2');
});

// ------------------------------------------------------------------ 3. build
check('phase 3 passes when every unit is merged and every verdict approves', () => {
  assertPass(run(root, 'check', '--phase', '3'), 3);
});

check('phase 3 refuses an unmerged unit', () => {
  const st = goodStatus();
  st.units.u1.state = 'submitted';
  writeJson(root, 'plan/STATUS.json', st);
  assertRefused(run(root, 'check', '--phase', '3'), 3, 'not merged: u1:submitted');
});

check('phase 3 refuses a unit whose verdict is not approve', () => {
  writeJson(root, 'plan/STATUS.json', goodStatus());
  writeJson(root, 'plan/reviews/u1-verdict.json', { unit: 'u1', verdict: 'request-changes', findings: [] });
  assertRefused(run(root, 'check', '--phase', '3'), 3, 'u1: request-changes');
  writeJson(root, 'plan/reviews/u1-verdict.json', { unit: 'u1', verdict: 'approve', findings: [] });
});

check('phase 3 refuses an open blocker finding', () => {
  writeJson(root, 'plan/reviews/aud-verdict.json', {
    unit: 'aud', verdict: 'approve', findings: [{ severity: 'blocker', text: 'x' }],
  });
  assertRefused(run(root, 'check', '--phase', '3'), 3, 'aud: 1 blocker');
  writeJson(root, 'plan/reviews/aud-verdict.json', { unit: 'aud', verdict: 'approve', findings: [] });
});

check('phase 3 advances to phase 4', () => {
  const r = run(root, 'advance');
  eq(r.code, 0, `advance failed: ${r.out.trim()}`);
  eq(readJson(root, 'workflow/WORKFLOW.json').phase, 4, 'phase after advancing 3');
});

// ------------------------------------------------------------------ 4. audit
// The whole point of this file: the auditor is discovered in STATUS.json, not units.json.
check('phase 4 refuses when STATUS.json drops the auditor "role" — the real defect', () => {
  const st = goodStatus();
  delete st.units.aud.role;                       // units.json still says role: auditor
  writeJson(root, 'plan/STATUS.json', st);
  const res = run(root, 'check', '--phase', '4');
  assertRefused(res, 4, 'no auditor unit in the plan');
  // and prove the misleading part: 01_plan/units.json still HAS an auditor
  const units = readJson(root, 'workflow/01_plan/units.json').units;
  assert(units.some((u) => u.role === 'auditor'), 'units.json still declares an auditor — the refusal is about STATUS.json');
});

check('phase 4 passes again the moment STATUS.json carries role: auditor', () => {
  writeJson(root, 'plan/STATUS.json', goodStatus());   // role restored, nothing else changed
  assertPass(run(root, 'check', '--phase', '4'), 4);
});

check('phase 4 refuses an auditor that is not merged', () => {
  const st = goodStatus();
  st.units.aud.state = 'submitted';
  writeJson(root, 'plan/STATUS.json', st);
  assertRefused(run(root, 'check', '--phase', '4'), 4, 'audit unit not merged: aud:submitted');
  writeJson(root, 'plan/STATUS.json', goodStatus());
});

check('phase 4 refuses a blocked audit verdict', () => {
  W(root, 'workflow/04_audit/audit.md', '# audit\n\nverdict: blocked\n- node -e "process.exit(0)" → exit 0\n');
  assertRefused(run(root, 'check', '--phase', '4'), 4, 'audit verdict is blocked');
});

check('phase 4 refuses a clean audit with no recorded run', () => {
  W(root, 'workflow/04_audit/audit.md', '# audit\n\nverdict: clean\n');
  assertRefused(run(root, 'check', '--phase', '4'), 4, 'records no exit 0');
});

check('phase 4 refuses an audit.md with no verdict line at all', () => {
  W(root, 'workflow/04_audit/audit.md', '# audit\n\n- node -e "process.exit(0)" → exit 0\n');
  assertRefused(run(root, 'check', '--phase', '4'), 4, 'no "verdict:" line');
});

check('phase 4 advances to phase 5 on a clean audit', () => {
  W(root, 'workflow/04_audit/audit.md', AUDIT_CLEAN);
  const r = run(root, 'advance');
  eq(r.code, 0, `advance failed: ${r.out.trim()}`);
  eq(readJson(root, 'workflow/WORKFLOW.json').phase, 5, 'phase after advancing 4');
});

// ------------------------------------------------------------------ 5. verify
check('phase 5 passes when every exit is 0', () => {
  W(root, 'workflow/05_verify/verify.md', VERIFY_CLEAN);
  assertPass(run(root, 'check', '--phase', '5'), 5);
});

check('phase 5 refuses a non-zero exit with no explanation', () => {
  // no bullet may follow the red exit: a line starting with "- " counts as the explanation
  W(root, 'workflow/05_verify/verify.md', '# Verification\n\nnpm ls yoastseo → (empty), exit 1\nnpm test → exit 0\n');
  assertRefused(run(root, 'check', '--phase', '5'), 5, 'non-zero exit(s) with no explanation');
});

check('phase 5 reads a following "- " bullet as the explanation of a red exit', () => {
  // documents the real rule: `exit N` + newline + a bullet satisfies the check,
  // so an unexplained red exit is only refused when nothing bulleted follows it.
  W(root, 'workflow/05_verify/verify.md', '# Verification\n\n- `npm ls yoastseo` → (empty), exit 1\n- `node x` → exit 0\n');
  assertPass(run(root, 'check', '--phase', '5'), 5);
});

check('phase 5 does not see an explanation hidden behind markdown emphasis', () => {
  // the exact shape that failed our real verify.md: `exit 1** — reason`
  W(root, 'workflow/05_verify/verify.md', '# Verification\n\n- `npm ls yoastseo` → **(empty), exit 1** — the engine is gone\n- `node x` → **exit 0**\n');
  assertRefused(run(root, 'check', '--phase', '5'), 5, 'non-zero exit(s) with no explanation');
});

check('phase 5 passes when the non-zero exit carries a plain explanation', () => {
  W(root, 'workflow/05_verify/verify.md', '# Verification\n\n- `npm ls yoastseo` → (empty), exit 1 — the engine is gone\n- `node x` → exit 0\n');
  assertPass(run(root, 'check', '--phase', '5'), 5);
});

check('phase 5 refuses a file that never records an exit 0', () => {
  W(root, 'workflow/05_verify/verify.md', '# Verification\n\n- `npm ci` → exit 1 — no network\n');
  assertRefused(run(root, 'check', '--phase', '5'), 5, 'never records an exit 0');
});

check('phase 5 advances to phase 6', () => {
  W(root, 'workflow/05_verify/verify.md', VERIFY_CLEAN);
  const r = run(root, 'advance');
  eq(r.code, 0, `advance failed: ${r.out.trim()}`);
  eq(readJson(root, 'workflow/WORKFLOW.json').phase, 6, 'phase after advancing 5');
});

// ------------------------------------------------------------------ 6. ship + finalize
check('phase 6 refuses before the final reviewer signs FINAL.md', () => {
  assertRefused(run(root, 'check', '--phase', '6'), 6, 'no FINAL.md');
});

check('phase 6 refuses a template placeholder decision', () => {
  W(root, 'workflow/06_ship/ship.md', '# Ship decision\n\ndecision: TODO <merge|release|park>\n');
  assertRefused(run(root, 'check', '--phase', '6'), 6, 'template placeholder');
  W(root, 'workflow/06_ship/ship.md', SHIP);
});

check('finalize signs FINAL.md with the decision and a recorded gate', () => {
  const r = run(root, 'finalize', '--by', 'fixture-owner', '--decision', 'merge the fixture');
  eq(r.code, 0, `finalize failed: ${r.out.trim()}`);
  const fin = fs.readFileSync(path.join(root, '.hermes', 'workflow', '06_ship', 'FINAL.md'), 'utf8');
  assert(fin.includes('signed by: **fixture-owner**'), 'FINAL.md should carry the signature');
  assert(/final gate: none declared/.test(fin), 'FINAL.md should record the gate (none declared)');
  assert(fin.includes('decision: merge the fixture'), 'FINAL.md should carry the decision');
  assert(fin.includes('- u1 (implementer) — merged'), 'FINAL.md should list the units with roles');
  assert(fin.includes('- aud (auditor) — merged'), 'FINAL.md should list the auditor');
});

check('finalize refuses while an earlier phase is red', () => {
  // break phase 3 behind the signature: an unmerged unit
  const st = goodStatus();
  st.units.u1.state = 'claimed';
  writeJson(root, 'plan/STATUS.json', st);
  assertRefused(run(root, 'finalize', '--by', 'nobody'), 3, 'phase 3 (build)');
  writeJson(root, 'plan/STATUS.json', goodStatus());
});

check('phase 6 passes once FINAL.md exists, and the workflow completes', () => {
  const r = run(root, 'advance');
  eq(r.code, 0, `advance failed: ${r.out.trim()}`);
  const st = readJson(root, 'workflow/WORKFLOW.json');
  eq(st.done, true, 'state.done');
  eq(st.history.length, 6, 'recorded phase history');
  assert(st.history.every((h) => h.check === 'pass'), 'every history row should be a pass');
});

// ------------------------------------------------------------------ report
if (!process.env.KEEP) {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
} else {
  console.log(`\nkept: ${roots.join('\n      ')}`);
}

const total = passed + failures.length;
if (failures.length) {
  console.error(`\n✗ ${failures.length}/${total} CHECKS FAILED`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\nALL ${passed} CHECKS PASSED`);
