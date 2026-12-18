# Content Studio (STUDIO-1) — the dashboard route

Route: **`/studio/$siteId/$pageId`** inside the authenticated dashboard (React + TS + Vite + Shadcn +
TanStack Router), built against [docs/STUDIO-CONTRACTS.md](STUDIO-CONTRACTS.md) §2.

Nothing here is a second product surface: the screen reuses the dashboard's shell (sidebar, header,
site selector, breadcrumb), its tokens (`src/styles/theme.css`), its i18n (`@/i18n`), its direction
and theme providers, and its HTTP client (`@/lib/api`, session cookie + CSRF).

## What the screen is made of

| Part | File | Notes |
| --- | --- | --- |
| Route | `src/routes/_authenticated/studio/$siteId/$pageId.tsx` | Website from the path, not from a search param |
| Screen | `src/features/studio/index.tsx` | Draft state, analysis, saves, focus mode, dirty guard |
| Editor | `src/features/studio/editor.tsx` | Tiptap React: toolbar, link/image dialogs, selected-image panel |
| Schema | `src/features/studio/extensions.ts` | StarterKit, Link, Image, Table, Placeholder, CharacterCount + `figure`/`figcaption`; `sanitizeHtml`, `docInventory` |
| Inspector | `src/features/studio/inspector.tsx` | Resizable split, metadata, search appearance, grouped findings, patch dialog |
| Analysis adapter | `src/features/studio/adapter.ts` | Response → problems → improvements → good; current value, fix, field, draft patch |
| HTTP | `src/features/studio/api.ts` | `POST …/analysis`, `PUT …/pages/:pid`, `POST /api/v1/pages/:pid/content`, capability probe |
| Publish UI | `src/features/studio/publish.tsx` | Target preview, result rendered verbatim |
| Copy | `src/features/studio/messages.ts` | AR + EN, beside the feature (the image screen's precedent) |
| Shell state | `src/stores/studio-focus.ts` | Read by `authenticated-layout.tsx` to hide nav + footer |

## Layout contract

- The authenticated layout renders the studio without the padded content column and with its own
  scroll (`main.overflow-hidden`); the document area scrolls inside the screen.
- Inspector: draggable separator, `role="separator"`, `aria-valuemin=300`, `aria-valuemax=45% of
  the workspace`, `aria-valuenow`, arrow keys, PageUp/PageDown, Home/End, double-click to reset.
  Width persists in `localStorage` and is clamped again when the window changes.
- Focus mode hides the sidebar and the inspector, keeps the header and both toolbars, and restores
  the previous state on exit and on unmount.

## Save wiring

- **Metadata** — `PUT /api/v1/websites/:id/pages/:pid` with `If-Match: "v<n>"`. Status says
  “metadata saved; body not published”.
- **Body** — `POST /api/v1/pages/:pageId/content` from contract §1, with
  `{ html, title, ifMatch, target, publish: true }`. The dialog names the file and the region before
  the call; the result panel shows `written`, `region` and `backup` exactly as returned.
- **Feature detection** — the screen probes the route once per page with an empty body (contract
  rule 2 rejects that before any write). A `404 NOT_FOUND` is the router saying the path is not
  served; the screen then says “body publishing unavailable in this build” and never reports a
  publish. The spec stubs the route to prove the request; the demo shows the honest state of the
  build it runs on.

## Analysis

`POST /api/v1/websites/:id/pages/:pid/analysis` — the same route the standalone editor uses — with
the draft's HTML, metadata and the outline/image/link inventory extracted from the Tiptap document.
The response is arranged, never recomputed: each finding keeps the engine's id, state, score,
`hasScore` and source; the current value comes from the response's measurements; the suggested fix
is the product's `recommendations` hint for that id. Group order is fixed at problems → improvements
→ good. “Preview fix” is offered only where the change is deterministic (insert the page title as an
H1 when the engine reports no H1; add the keyphrase to a title or description that lacks it) and
applies to the draft only, after showing the before/after.

## Tests

`tests/acceptance/09-studio.spec.ts` proves: keyboard resize inside 300px/45%, focus mode hides and
restores nav + inspector, group order and the four finding facts, AR→EN direction switch, and the
publish request/result (stubbed route). The legacy suite (01–08) is untouched; it still exercises the
standalone `/editor`, which this workstream did not modify.

Evidence script: `tests/acceptance/lib/capture-studio.mjs` against a running product instance.
