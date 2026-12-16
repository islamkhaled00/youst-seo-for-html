# Vendored foundation — shadcn-admin

The RankMadar dashboard is built on **satnaing/shadcn-admin**, vendored at a pinned commit.
This file records what came from upstream, under which licence, and every deliberate change.

## Provenance

| | |
|---|---|
| Upstream | https://github.com/satnaing/shadcn-admin |
| Clone URL | `https://github.com/satnaing/shadcn-admin.git` |
| Pinned commit | `de00d9aecf83d50a2aba9770fdf25c4811b39281` |
| Upstream version | `2.2.1` (package.json at that commit) |
| Licence | MIT, © 2024 Sat Naing — `dashboard/LICENSE`, copied verbatim and unmodified |
| Vendored into | `dashboard/` (top-level, this directory) |

The upstream tree (266 files, ~4.4 MB) was copied without its `.git` directory and without the
`.github/`, `.vscode/`, `.prettierrc`, `.prettierignore` and `.tanstack/` project meta that belongs to
upstream's own repository rather than to this product. `dashboard/LICENSE` is the byte-for-byte
upstream licence (same SHA-256 as the file in the pinned commit); `dashboard/.gitattributes` marks it
`-text` so git never normalises its line endings. No copyright line, licence text or third-party
notice was edited or removed anywhere.

## What was removed (and why)

The template ships a demo product around the component library. None of it is part of RankMadar.

| Removed | Reason |
|---|---|
| `src/features/{apps,chats,tasks,users,dashboard}/**` | demo data (faker-generated users, tasks, kanban, chat, music/clerk-style app list) |
| `src/features/auth/{sign-up,forgot-password,otp}/**`, `src/routes/(auth)/{sign-up,sign-in-2,forgot-password,otp}.tsx` | mock auth flows that could be mistaken for a working login |
| `src/features/auth/sign-in/components/user-auth-form.tsx` (original) | replaced: it simulated success with `sleep(2000)`, a mock user and `mock-access-token` |
| `src/stores/auth-store.ts` (original) | replaced: it stored a fake access token in a readable cookie |
| `src/routes/_authenticated/{apps,chats,tasks,users,help-center,errors,settings}` | routes for the removed demo surfaces |
| `src/components/{command-menu,config-drawer,coming-soon,date-picker,long-text,profile-dropdown,select-dropdown,search,sidebar-sponsors,team-switcher,app-title,data-table}` | demo navigation, settings drawer, fake "teams" switcher and sponsor block |
| `src/components/ui/{calendar,input-otp,radio-group,switch,tabs,table,checkbox,textarea,popover}.tsx` | unused primitives whose packages (`react-day-picker`, `input-otp`, `@radix-ui/react-{radio-group,switch,tabs,checkbox,popover}`) were dropped with the demo; keeping the files would have kept dead dependencies |
| `src/components/layout/{main,top-nav}.tsx`, `src/components/layout/data/sidebar-data.ts` | demo navigation data (fake user `satnaing`, fake teams, links to removed pages) |
| `public/images/*` (shadcn favicon/screenshot set) | replaced by `public/brand/*` |
| `src/assets/brand-icons`, `src/assets/custom`, `src/assets/logo.tsx` | GitHub/Facebook brand marks and template logo |
| `src/**/*.test.tsx`, `src/test-utils`, `vitest` tooling | they assert the demo components that were removed; `pnpm run test` would otherwise fail on deleted files |
| `CHANGELOG.md`, `cz.yaml`, `knip.config.ts`, `netlify.toml`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` | template release/netlify/dead-code tooling not used by this product |
| Google Fonts `<link>` tags in `index.html` | the dashboard must run offline and under a `default-src 'self'` CSP; the UI uses the platform font stack (`Segoe UI`/`Noto Sans Arabic`/`system-ui`) instead |

## What was added (product code, not upstream)

| Area | Files |
|---|---|
| Real session | `src/lib/api.ts`, `src/stores/auth-store.ts` (rewritten), `src/features/auth/**`, `src/routes/(auth)/sign-in.tsx`, `src/routes/_authenticated/route.tsx` |
| Bilingual shell | `src/i18n/**`, `src/context/{direction-provider.tsx (adapted), site-provider.tsx, page-search-provider.tsx, breadcrumb-store.ts}` |
| Product screens | `src/features/{dashboard,websites,pages,editor,revisions,settings,integrations,about,errors}/**` |
| Shell parts | `src/components/{layout/**, brand-mark.tsx, breadcrumbs.tsx, page-header.tsx, states.tsx, status-badge.tsx, lang-switch.tsx, theme-switch.tsx, sign-out-dialog.tsx, skip-to-main.tsx, navigation-progress.tsx}` |
| Brand | `public/brand/rankmadar-logo.png` (locked master, SHA-256 `306b6711…2832`), `public/brand/rankmadar-logo-720.png` (pure downscale for display), `public/brand/favicon-{64,192}.png` (whole artwork letterboxed on midnight), `src/styles/theme.css` |
| Routes | `src/routes/_authenticated/{index,websites/*,pages/*,editor,revisions,settings,integrations,about}.tsx` |

### Theme and component customisations (merge carefully on an upstream update)

- `src/styles/theme.css` — rewritten with the RankMadar tokens; the shadcn variable names are unchanged.
- `src/styles/index.css` — active-sidebar rule (emerald), `bdi` isolation, base font stack.
- `src/components/ui/command.tsx` — one added optional prop (`shouldFilter`) on `CommandDialog`, so a
  server-backed page list can filter itself instead of being filtered twice by cmdk.
- `src/context/direction-provider.tsx` — default direction derived from the persisted `lang` cookie
  when no `dir` cookie exists (the upstream default was a hard-coded `ltr`).
- Every other upstream component is unmodified, including the RTL-customised set the local adapter
  warns about (`alert-dialog`, `dialog`, `dropdown-menu`, `select`, `sheet`, `sidebar`,
  `separator`, `scroll-area`, `sonner`): diff and merge those individually on an upstream update.

## Dependencies

`package.json` keeps the upstream dependency set minus what the removed demo used:
`@faker-js/faker`, `recharts`, `@tanstack/react-table`, `@tanstack/react-query-devtools`,
`@tanstack/react-router-devtools`, `react-day-picker`, `input-otp`, `@radix-ui/react-icons`,
`@radix-ui/react-{checkbox,popover,radio-group,switch,tabs}` and the whole `vitest` /
`@tanstack/eslint-plugin-query` test stack.

No runtime dependency was added: the client uses `axios` (already upstream), `@tanstack/react-query`,
`@tanstack/react-router`, `zustand`, `lucide-react`, `sonner`, `cmdk`, `tailwindcss` v4 and the Radix
primitives that were already vendored.

### Package manager deviation

Upstream pins `packageManager: pnpm@12.23.0` and ships `pnpm-lock.yaml`. The build host has npm 11 and
no pnpm 12, and this directory is not part of a pnpm workspace. The manifest therefore declares
`packageManager: npm@11.9.0` and `package-lock.json` is the lockfile. Everything else about the
dependency set is upstream. If you move back to pnpm, run `pnpm import` to rebuild the lockfile from
`package-lock.json` rather than hand-writing one.

### Build order

`npm run build` is `vite build && tsc -b`, not upstream's `tsc -b && vite build`: the TanStack Router
plugin regenerates `src/routeTree.gen.ts` during the Vite build, and type-checking before that would
check a stale route tree on a checkout that just gained a route. `src/routeTree.gen.ts` is committed
because it is the router's compiled input, and it is regenerated on every build.
