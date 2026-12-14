# Decisions (recorded from the owner's authorisation)

| # | question | decision |
|---|---|---|
| d1 | Do we rebuild accepted work? | No. u1 (PostgreSQL keyphrase lifecycle) and everything in the green baseline stays. |
| d2 | Who approves execution? | The project owner, in chat, authorising the master plan (S01–S12). Recorded here rather than re-asked. |
| d3 | Parallelism? | One git worktree and branch per unit, disjoint `owns`; shared files (package.json, ci.yml, WASM artifact) are serialised through the orchestrator. |
| d4 | What proves a unit? | The command in its `accept` list, run by the session, plus CI for anything touching the server or the browser. No claim without output. |
| d5 | Legacy fallback? | The unexplained "legacy engine answers without yoastseo" question is a u2 deliverable, not something to work around. |
| d6 | Third-party dependency removal? | Only after u2 is accepted; no licensing conclusions, GPL obligations preserved. |
| d7 | Release actions? | Publishing, merging to `main`, moving tags and deploying are explicitly out of scope without a separate approval. |
| d8 | Blocked external credentials? | Record the exact blocker, mark the requirement BLOCKED, continue other ready work; never fabricate external evidence. |
