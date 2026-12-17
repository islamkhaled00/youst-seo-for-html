# RankMadar Studio — shared contracts (STUDIO-1…4)

Baseline: `a70c9e6` (branch `studio`, tag `baseline-studio-2026-12-18`). Nothing here changes the
frozen `m7-parity` / `d02af6a` line, `main`, or the published artifacts.

Four workstreams build against these contracts **before** their own implementation. If a workstream
needs a change, it edits this file first and says so in its report.

## 1. Content publishing contract (STUDIO-2 owns the server side)

`POST /api/v1/pages/:pageId/content` — the only route that writes page body.

Request:
```json
{
  "html": "<h1>…</h1><p>…</p>",
  "title": "visible page title",
  "ifMatch": "<revision id or etag>",
  "target": { "kind": "static-html", "file": "products/index.html", "region": "main" },
  "publish": true
}
```

Rules, all enforced server-side (never in the UI):

1. **Region, never the document.** The write replaces exactly one marked region. Region resolution
   order: explicit `data-rm-region="<name>"` in the target file → configured selector for the site →
   refuse. If a region cannot be identified the request fails `422 ENoRegionWritable`; nothing is
   written. The empty-editable fallback is forbidden.
2. **Validate before writing.** Re-parse the produced file, require the region to exist exactly once,
   require the prefix and suffix bytes outside the region to be byte-identical to the original, and
   require the sanitised body to be unchanged by a second sanitise pass (idempotence).
3. **Sanitise with an allowlist**, applied on the way in *and* on the way out: `h1…h6, p, ul, ol, li,
   strong, em, u, s, a[href,rel,target,title], img[src,alt,title,width,height], figure,
   figcaption, blockquote, table, thead, tbody, tr, th, td, br, hr, code, pre`. No `<script>`, no
   `<style>`, no `on*`, no `javascript:`, no `data:` except `data:image/(png|jpeg|webp|avif)`.
4. **Atomic write**: write to `<file>.rm-tmp-<pid>` in the same directory, `fsync`, then `rename`
   over the original. A crash leaves either the old file or the new one.
5. **Backups are versioned, not overwritten**: `.bak/<sha256-of-previous-content>-<iso>.html`
   alongside the file, plus the existing `.bak` for compatibility. Restore takes a backup name.
6. **Optimistic concurrency**: the write requires `ifMatch` equal to the file's current revision;
   mismatch → `409 EConflict` with the current revision, and no write.
7. **Audit + revision** recorded in the store: actor, site, page, file, region, bytes before/after,
   backup path, revision id, timestamp. Revisions are listable and restorable.
8. **Authorisation chain**: session → user role (`editor`/`admin`) → tenant → site membership →
   page belongs to site → target file inside the site root after `realpath` (no traversal, no
   symlink escape). CSRF token required for state-changing calls; the token is per session and
   never accepted from a query string.
9. **Non-writable integrations** (`nextjs`, `ssr`, `ssg`, `cms`) return `501 ENotWritable` with a
   `mechanism` field naming what the user should use instead. Never claim publication.
10. **Response**: `{ written, revision, backup, region, bytesBefore, bytesAfter, unchangedOutsideRegion }`.

The UI contract: the studio shows `written:true` **only** when the server returned it, and shows the
region and the backup name it received. Metadata-only saves keep their own wording ("metadata
saved; body not published").

## 2. Studio UI contract (STUDIO-1 owns the shell)

Route `/studio/$siteId/$pageId` inside the existing dashboard (React + TS + Vite + Shadcn + TanStack
Router). Reuses the dashboard's components and tokens — no parallel stylesheet, no second editor.

- Shell: collapsible nav, document area (flex-grow, own scroll), resizable SEO inspector (min 300px,
  max 45%, keyboard-draggable), compact toolbar above the document.
- Editor: Tiptap React (open-source core + `starter-kit`, `link`, `image`, `table`, `placeholder`,
  `character-count`), locally bundled; JSON document in state, sanitised HTML on save.
- Focus mode hides nav + inspector, keeps toolbar, restores on exit.
- Dirty state blocks navigation with a confirm; every publish shows the server's region + backup.
- Images inside the studio: insert, caption, alt, alignment, and an **Optimize image** deep link to
  the Image Studio. No image inspector tab here.
- Accessibility: every control keyboard reachable, visible focus ring, `aria-live` for save state.
- AR/RTL and EN/LTR, light/dark — via the dashboard's own theme mechanism and logical CSS.

## 3. SEO Assistant (STUDIO-3)

Consumes the existing analysis API and `RankMadarAnalysis` grouping; no second engine. Search
appearance, SEO/readability separated, problems → improvements → good, each finding with its check
id, current value, explanation, suggested fix, highlight and jump-to-field, preview-then-apply to the
*draft* (never directly to the published page), re-analysis after apply.

## 4. Image Optimization Studio (STUDIO-3)

Independent sidebar section `/images`: grid/list of the library with website/page filters, findings,
metadata editing, compression, resize, WebP/AVIF, before/after sizes, bulk queue with progress,
backup and restore, shared-reference protection (refuse to rewrite a file referenced by pages not in
scope). Reuses `@rankmadar/images` and the existing Sharp pipeline; nothing new is invented here.

## 5. Acceptance (STUDIO-4 owns the proof)

End-to-end from the installed product, on a real static site copy: change title + H1, a paragraph,
bolding, an internal link, an image alt; analyse; publish; reload; open the physical file and diff it
— the supported changes present, **everything outside the region byte-identical**; restore the
previous revision and diff again. Then the security matrix: cross-tenant read/write refusal, role
refusal, CSRF absence refusal, traversal attempts, 409 on concurrent edit, no-region refusal, and
the non-writable integrations returning 501.

Screenshots for owner review come from the installed product: full studio, focus mode, AR, EN, SEO
assistant, suggested fix, search appearance, image studio, image details, mobile, dark, and the real
page after publishing.
