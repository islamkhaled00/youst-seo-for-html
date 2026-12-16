# rankmadar-keyphrase-distribution (Rust → WebAssembly)

Independent implementation. Not a translation of any third-party engine: the region model,
thresholds, scoring and wording are defined here.

## Measured on this machine (2026-12-14)

| metric | value |
|---|---|
| rustc / cargo | 1.100.1 |
| target | wasm32-unknown-unknown (installed via rustup) |
| build | `cargo build --release --target wasm32-unknown-unknown` → exit 0 |
| artifact | `dist/rankmadar_keyphrase_distribution.wasm` |
| raw size | **66,305 B** |
| gzip (level 9) | **26,966 B** |
| brotli | **23,155 B** |
| size budget | 307,200 B (300 KiB) — **under** |
| `cargo fmt --check` | exit 0 |
| `cargo clippy --all-targets -D warnings` | exit 0 |
| `cargo test` | 11 passed, 0 failed |
| wasm integration (`tests/m7-wasm.test.mjs`) | 6 passed, 0 failed |

No wasm-bindgen, no wasm-pack: the module exposes a plain C ABI (`youst_alloc`,
`youst_assess`, `youst_free`) over NUL-separated UTF-8 fields with a length-prefixed payload, so a
customer needs neither Rust nor Cargo.

## Assessment model (documented, independently chosen)

- Regions = paragraphs and headings; a hit is a whole-phrase match with word boundaries.
- `not_applicable` below 150 words or fewer than 2 regions.
- `missing` = zero hits · `concentrated` = one region holds ≥60% of hits ·
  `uneven` = fewer than half the regions covered · `even` = otherwise.
- Score: `even` → 100 − (uncovered%)/2 · `uneven` → 40 + coverage/2 (≤60) · `concentrated` → 35.
- Arabic normalisation removes tatweel and harakat, folds أإآ→ا and ى→ي, and **keeps** ta
  marbuta (folding it would merge real words).

## Not done

No JavaScript-contract integration (the editor still uses the Yoast-derived assessment), no
benchmarks, no recorder-based replay: this component was developed as an original feature, not a
migration, so it has no legacy oracle.
