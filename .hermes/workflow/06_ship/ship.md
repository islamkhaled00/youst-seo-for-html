# Ship decision

decision: park
deliver the branch m7-parity; merging to main, tagging and publishing are the owner's decisions and were out of scope.

Reason: every mandatory technical gate passes and the independent audit is clean, but the release-facing
actions (merge to `main`, semantic version and tag, npm publication, announcement) are the project owner's
decisions and were explicitly excluded from this run's authorization.

## What is ready
- Independent Rust/WASM analysis engine is authoritative for API, editor, CLI and packaged installs; the vendor
  engine is removed from the dependency tree, the lockfile and the runtime.
- Scores come from `rust-score`; unavailable assessments report a state instead of a perfect score.
- Keyphrase persistence (27/27), live cache (17/17), PostgreSQL browser suite in CI, 18/18 browser matrix,
  content intelligence (43 checks), scan/locale regression (29 checks).
- Audit: `verdict: clean`.

## Known limitations carried forward (non-blocking, documented)
- In-browser analysis retired with the vendor engine; the admin/demo/overlay say analysis runs server-side.
- Readability scores moved (78 → 40 on the fixed test page) because the independent thresholds differ; explained
  by the documented weights, and the auditor confirmed the engine numbers did not move across the fix.
- Endpoint coerces any non-`en` locale to `ar`; lang-less pages still fall back to `ar`.
- `titleWidth` is null on the independent path; per-check `source` is not on the HTTP wire shape.
- Nine M7 suites run outside `test:all`; the scan/locale one is now inside it.
- M6 documentation rows and M8–M11 remain out of scope for this run (M6 acceptance documentation still to write).
