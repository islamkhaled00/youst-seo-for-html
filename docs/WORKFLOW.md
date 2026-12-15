# Delivery workflow gate — how it resolves its inputs

`.hermes/workflow/` is a run of the `delivery-workflow` skill. The gate is
`<skill>/scripts/workflow.mjs`; every phase has one `evaluate()` branch, and `check`,
`advance`, `status` and `finalize` all call that same branch. Nothing advances on a
hand-written verdict — `advance` runs the check first.

This file exists because the phase-4 refusal `no auditor unit in the plan` pointed at a
plan that *did* contain an auditor, and the resolution chain was not written down
anywhere. It is now.

## Two different trees — do not confuse them

| tree | written by | what it is |
|---|---|---|
| `.hermes/workflow/` | `delivery-workflow` (`init`, `check`, `advance`, `approve`, `finalize`) | the six phase folders, `WORKFLOW.json` state, and the phase artifacts (`plan.md`, `units.json`, `audit.md`, `verify.md`, `ship.md`, `FINAL.md`) |
| `.hermes/plan/` | `multi-session-delivery` (`init.mjs`, `claim.mjs`, `submit.mjs`, `merge.mjs`) | `plan.json`, `STATUS.json` (keyed by unit id), `units/<id>.json`, `reviews/<id>-verdict.json` |

`delivery-workflow` writes only the first. It **reads** the second during phases 3 and 4.
`multi-session-delivery` is the owner of `STATUS.json` — its `scripts/init.mjs` builds each
entry as

```js
status.units[u.id] = {
  state: 'pending', wave, branch, role: u.role, owns, forbids, depends, accept, skills, tools, ...
}
```

so `role` is part of the documented `multi-session-delivery/status@1` shape, carried
straight from the plan's `units[].role`.

## Root resolution

`--root <dir>` (or the current directory when omitted) → `path.resolve()` → every path
below is `path.join(root, …)`. The script never uses the repository root inferred from git
and never reads a path relative to the skill. `check --root .` and `check` from inside the
root are equivalent; a `--root` pointing at a parent directory finds nothing.

## Phase-by-phase resolution chain

| phase | file (relative to `--root`) | key / field read | passes when |
|---|---|---|---|
| 1 plan | `.hermes/workflow/01_plan/plan.md` | text | exists, no `TODO`, ≥15 non-empty lines |
| | `.hermes/workflow/01_plan/units.json` | `units[]` (or a bare array) | every unit has `id`, non-empty `owns[]`, non-empty `accept[]`, and `role` ∈ `implementer|auditor`; **at least one unit has `role: "auditor"`** |
| | `.hermes/workflow/01_plan/decisions.md` | non-`#` lines | ≥1 decision line |
| 2 approve | `.hermes/workflow/02_approve/APPROVAL.json` | `hash` | equals `sha256(plan.md + "\0" + units.json)` — any edit to either file makes it **APPROVAL STALE** |
| | `.hermes/workflow/01_plan/units.json` | `units[].skills[]`, `units[].tools[]` | every declared skill resolves to a `SKILL.md`, every tool answers `--version` |
| 3 build | `.hermes/plan/STATUS.json` | `units` (object, required) | exists and has at least one entry |
| | | `units.<id>.state` | **every** entry is `"merged"` |
| | `.hermes/plan/reviews/<id>-verdict.json` | `verdict`, `findings[]` | one per `STATUS.json` id (not per `units.json` id): `verdict === "approve"` and no `findings[]` with `severity === "blocker"` |
| | `.hermes/plan/STATUS.json` | `units.<id>.gateResult.exit` | no recorded gate result has a non-zero `exit` |
| 4 audit | `.hermes/plan/STATUS.json` | `units.<id>.role` | **at least one entry with `role === "auditor"`** ← *this is the one that failed* |
| | | `units.<auditor>.state` | every auditor entry is `"merged"` |
| | `.hermes/workflow/04_audit/audit.md` | `^verdict:\s*(\w+)` per line | exists; the **last** `verdict:` line is `clean`; the file contains `exit 0` somewhere |
| 5 verify | `.hermes/workflow/05_verify/verify.md` | `exit <n>` | ≥1 `exit 0`; every non-zero exit has an explanation |
| 6 ship | `.hermes/workflow/06_ship/ship.md` | `^decision:\s*(\S.*)$` | exists, not `TODO…`, no `<…>` placeholder |
| | `.hermes/workflow/06_ship/FINAL.md` | `final gate: … exit 0` or `… none declared` | written by `finalize`; `advance` refuses phase 6 without it |

`WORKFLOW.json` (`schema`, `project`, `gate`, `phase`, `history[]`, `done`) is the only
mutable state. Editing it by hand does not advance anything: `advance` re-runs the phase
check and writes `history[]` itself.

## Phase 4 in detail — the defect this run diagnosed

```js
const s = statusOf(root);                        // .hermes/plan/STATUS.json, needs s.units
const auditors = Object.entries(s.units)
  .filter(([, u]) => (u.role || 'implementer') === 'auditor');
if (!auditors.length) return no('no auditor unit in the plan — add one with role: auditor');
```

Three consequences that are easy to get wrong:

1. **It reads `STATUS.json`, not `units.json` and not `plan.json.`** Phase 1 validates the
   auditor in `.hermes/workflow/01_plan/units.json`; phase 4 looks for it in
   `.hermes/plan/STATUS.json`. A run can satisfy phase 1 and fail phase 4 with the two
   files disagreeing, which is exactly what happened here: `units.json` and `plan.json`
   both said `{"id":"aud","role":"auditor"}`, and every `STATUS.json` entry was missing the
   `role` key, so `(u.role || 'implementer')` degraded all ten to `implementer`.
2. **The message names "the plan" for a file that is not the plan.** Read it as
   `STATUS.json has no unit with role: auditor`.
3. **The fix is data, not state.** Adding `role` to each `STATUS.json` entry changes no
   claim — `role` is already in `plan.json` and `units.json` — and flips the verdict
   without touching `state: "merged"`. Do not delete units, do not pre-fill a verdict.

A `STATUS.json` that was hand-assembled instead of produced by
`multi-session-delivery/scripts/init.mjs` is the usual way this field goes missing. Check
with:

```bash
node -e 'const s=require("./.hermes/plan/STATUS.json");
for(const [id,u] of Object.entries(s.units)) console.log(id, u.state, u.role)'
```

## Phase 5 in detail — the explanation rule

```js
const exits = [...txt.matchAll(/exit\s+(\d+)/gi)].map(m => Number(m[1]));
const bad = exits.filter(n => n !== 0);
const explained = /exit\s+[1-9]\d*\s*(?:—|-|:|\()/i.test(txt);
if (bad.length && !explained) return no(`verify.md records ${bad.length} non-zero exit(s) with no explanation`);
```

The explanation must sit **immediately** after the number, separated only by whitespace and
one of `—`, `-`, `:` or `(`. Two consequences:

- Markdown emphasis hides it. ``**exit 1** — reason`` and `` exit 1** — reason`` both fail,
  because the `*` is neither whitespace nor one of the four characters. Write
  `→ (empty), exit 1 — reason`.
- Any line that *starts* with `- ` after a red exit satisfies the check, because `\s*`
  crosses the newline and the bullet's own dash matches. So an unexplained red exit is only
  refused when no bulleted line follows it.

Both behaviours are pinned in `tools/workflow-check.test.mjs`.

## Phase 6 — `advance` needs `finalize`

`advance` evaluates phase 6 without the `preFinal` flag, so it requires `FINAL.md`.
`finalize --by "<name>" [--decision "…"]` is the only thing that writes it, and it refuses
unless phases 3, 4 and 5 already pass and `ship.md` carries a real decision. If
`WORKFLOW.json` has a non-null `gate`, `finalize` **runs that command in `--root`** and
refuses on a red exit; with no gate declared it records `final gate: none declared`.

Order for the last two phases:

```bash
node <skill>/scripts/workflow.mjs advance --root .            # 4 → 5
node <skill>/scripts/workflow.mjs advance --root .            # 5 → 6
node <skill>/scripts/workflow.mjs finalize --by "<name>" --decision "…" --root .
node <skill>/scripts/workflow.mjs advance --root .            # 6 → done
```

## Canonical forms (copy these)

```
01_plan/units.json      { "units": [ { "id", "role": "implementer"|"auditor", "owns": [..], "accept": [..], "skills": [..], "tools": [..] } ] }
plan/STATUS.json        { "units": { "<id>": { "id", "state": "merged", "role": "implementer"|"auditor", ... } } }
plan/reviews/<id>.json  { "verdict": "approve", "findings": [] }
04_audit/audit.md       … verdict: clean … at least one `exit 0`
05_verify/verify.md     `cmd` → exit 0        |  `cmd` → (empty), exit 1 — why
06_ship/ship.md         decision: park|merge|release
```

## Running the gate and its regression test

```bash
node "<skill>/scripts/workflow.mjs" check --root .          # writes <phase>/check.md
node "<skill>/scripts/workflow.mjs" status --root .         # every phase, one line each
node tools/workflow-check.test.mjs                          # 33 checks, temp fixture, real script
DELIVERY_WORKFLOW="<other>/workflow.mjs" node tools/workflow-check.test.mjs
```

The test builds a throwaway `.hermes` tree under the OS temp dir, runs the real
`workflow.mjs` against it, drives a correct record set from phase 1 to `done`, and asserts
each refusal — including the exact pair `role` present → pass / `role` removed →
`no auditor unit in the plan`. It never touches this repository's own `.hermes`, and it
fails loudly if it cannot find the script rather than skipping.
