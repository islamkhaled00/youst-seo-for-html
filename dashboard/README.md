# RankMadar dashboard

The RankMadar administration SPA — a vendored, stripped and re-branded
[satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin) (MIT, pinned commit in
[`VENDOR.md`](./VENDOR.md)).

It is **not** a standalone product: `server/admin.mjs` in the repository root serves the built files
under `/admin/app` (history fallback included), and every byte of data comes from the product's own
same-origin API (`/api/v1`, `/api/admin`). There is no second dev server in production and no mock
backend anywhere.

## Build

```bash
cd dashboard
npm ci            # package-lock.json is the lockfile
npm run build     # vite build && tsc -b  → dist/
```

The build output (`dist/`) is committed, because the frozen demo has to serve the dashboard without a
Node toolchain. Re-build it whenever the source changes.

`npm run dev` starts Vite for local UI work only (it proxies nothing; point it at a running product
server with `base` unchanged — the SPA expects same-origin `/api/*`).

## What it does

- Signs in against the real `POST /api/v1/auth/login` (HttpOnly `yse_sid` cookie, `x-csrf-token` for
  mutations). There is no demo mode: an unauthenticated visitor lands on the sign-in screen, and a
  rejected sign-in shows the server's own error code.
- Arabic and English with RTL/LTR from the upstream `DirectionProvider`, persisted in cookies, plus
  light/dark themes and a persisted sidebar layout.
- Dashboard, Websites, Pages, SEO editor entry, Revisions, Integrations, Settings and About are wired
  to live endpoints. Content Intelligence, Links, Redirects, Schema, Sitemaps and Reports have no
  endpoint in this build and are rendered as explicitly unavailable controls, never as dead links.

## Evidence scripts

Both read the demo administrator credentials from a file path you pass in — they never contain a
password — and need Playwright with Chromium available in the checkout.

```bash
# API responses the shell consumes (writes redacted JSON)
node scripts/capture-api-evidence.mjs http://127.0.0.1:4391 <credsFile> ../docs/ui-evidence/uxa/api

# browser acceptance: AR/EN, light/dark, 1440px and 390px, sidebar, site switch, page search
node scripts/ui-evidence.mjs http://127.0.0.1:4391 <credsFile> ../docs/ui-evidence/uxa
```

## Licence

MIT, © 2024 Sat Naing — see [`LICENSE`](./LICENSE). The product around it is GPL-3.0.
