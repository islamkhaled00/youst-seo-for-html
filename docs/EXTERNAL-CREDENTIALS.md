# EXTERNAL CREDENTIALS — exactly what unblocks each blocked acceptance

> One list, four providers, no secrets. Every name here is read from the code (`packages/rankmadar-github/src/config.mjs`,
> `packages/rankmadar-integrations/src/{gsc,psi,indexnow,vault}.mjs`), not from memory. Values are **never**
> written here: this file names variables, files and permissions, and describes how to obtain them.
>
> Everything below is **PENDING**. No live call to github.com, Google or IndexNow has been made from this
> repository's test runs — see `docs/M8-ACCEPTANCE.md` §4 and `docs/M10-ACCEPTANCE.md` §4.

---

## 1. GitHub App (M8)

### 1.1 Environment variables

| Variable | Required | What it is / how to obtain |
|---|---|---|
| `GITHUB_APP_ID` | yes | Numeric App id. GitHub → **Settings → Developer settings → GitHub Apps → (your app) → App ID**. |
| `GITHUB_APP_PRIVATE_KEY_PATH` | one of these two | Path to the downloaded `.pem`, **outside the repository** (`.gitignore` already refuses `*.pem`, `*.p8`, `github-app.private-key`). Same page → *Private keys → Generate a private key*. |
| `GITHUB_APP_PRIVATE_KEY` | one of these two | The PEM inline (for container secrets managers). Never in a file inside the tree. |
| `GITHUB_WEBHOOK_SECRET` | yes once the App is configured | 32+ random characters you invent; identical on GitHub's *Webhook* page and in the server env: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. |
| `GITHUB_SANDBOX_REPO` | for acceptance only | `owner/name` of the **one** sandbox repository the App is installed on. |
| `GITHUB_SANDBOX_INSTALLATION_ID` | for acceptance only | Installation id from the `installation` webhook payload (or the App's *Installations* page). |
| `GITHUB_API_BASE` | no | Overrides `https://api.github.com` (only for a GitHub Enterprise sandbox). |
| `GITHUB_APP_SLUG`, `GITHUB_APP_SETUP_URL`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | no | Used to render the "install this App" button. Not needed for the API flow. |

### 1.2 App permissions and events (least privilege — enforced by the code)

| Scope | Level | Why |
|---|---|---|
| `metadata` | read | list the installation's repositories |
| `contents` | **write** | create blob → tree → commit **on a new branch only** |
| `pull_requests` | **write** | open the PR that carries the proposed change |

Events: `installation`, `installation_repositories`, `repository`. Nothing else is requested — no `administration`,
no `secrets`, no `actions`, no `members`, no `emails`. `contents:write` is the single scope GitHub cannot narrow
further, which is why the workflow refuses the default and any protected branch.

### 1.3 Steps to obtain and to run the blocked acceptance

1. Create the App (Settings → Developer settings → GitHub Apps → *New GitHub App*), set the permissions/events above.
2. Generate and download the private key **outside** the repository; export `GITHUB_APP_PRIVATE_KEY_PATH`.
3. Set `GITHUB_WEBHOOK_SECRET`, expose `POST /api/v1/github/webhook` over https (a tunnel is fine), install the App
   on the sandbox repository.
4. Claim the installation: `POST /api/v1/github/installations/<id>/claim {"orgId":"<org>"}`.
5. `POST /api/v1/github/repositories/<owner>/<repo>/seo-pr {"installationId":"<id>","keyphrase":"<phrase>"}` and
   confirm the PR body carries the before/after table and that only authorised files changed.
6. Negative acceptance: revoke the installation (403), rotate the key (exactly one silent refresh, then success),
   re-deliver a webhook id (`202 duplicate`, no second PR).

### 1.4 What stays unproven without it

The offline suite (`tests/m8-github-app.test.mjs`) proves JWT signing, HMAC verification, dedupe, caching, permission
refusal and the PR assembly against recorded payloads. It cannot prove: the App id/private key pair is accepted by
github.com, the installation token exchange succeeds, or GitHub actually opens the PR.

---

## 2. Google Search Console (M10)

| Item | Value / how to obtain |
|---|---|
| `RANKMADAR_GSC_SERVICE_ACCOUNT` | Path to the service-account JSON **or** the JSON itself. Google Cloud console → *APIs & Services → Enable APIs → **Google Search Console API*** → *Credentials → Create credentials → Service account* → *Keys → Add key → JSON*. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Fallback path to the same JSON (standard Google variable). |
| `RANKMADAR_GSC_CLIENT_EMAIL` + `RANKMADAR_GSC_PRIVATE_KEY` | The two fields of that JSON, if you cannot mount a file. `\n` escapes in the PEM are accepted. |
| Search Console **property** | Not guessed. Either select the property with `POST /api/v1/integrations/search-console/property` or the API answers `needs_credentials` with `missing:["gsc_property"]`. Accepted forms: `sc-domain:example.com`, or `https://example.com/` (trailing slash required when the path is empty). |
| Google-side permission | Add the service-account e-mail as a user of the property in Search Console → *Settings → Users and permissions* (**Restricted** is enough for reads). |

Blocked acceptance: a real 28-day query/page report ending 3 days before the clock (`GSC.DATA_LAG_DAYS`).

## 3. PageSpeed Insights + Chrome UX Report (M10)

| Item | Value / how to obtain |
|---|---|
| `RANKMADAR_PSI_API_KEY` | A Google Cloud **API key** with *PageSpeed Insights API* **and** *Chrome UX Report API* enabled (Credentials → *Create credentials → API key*). |
| `PSI_API_KEY` / `GOOGLE_API_KEY` | Accepted fallbacks for the same value. |
| Quota | Both APIs share the key's quota. The code caches results and honours `Retry-After`; the daily limit is the provider's, not ours. |

Blocked acceptance: one real lab run (`strategy=mobile|desktop`) and one real field (CrUX) record for a URL that has
enough traffic to appear in the CrUX dataset.

## 4. IndexNow (M10)

| Item | Value / how to obtain |
|---|---|
| `RANKMADAR_INDEXNOW_KEY` | 8–128 characters of `[A-Za-z0-9-]`. Generate with `node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"` or `POST /api/v1/integrations/indexnow/key`. |
| Public key file | Must be served at `https://<host>/<key>.txt` containing only the key. `server/integrations.mjs` serves it at `GET /<key>.txt` **only** when it matches the configured key (404 otherwise). |
| Participation | IndexNow covers Bing, Yandex, Seznam, Naver. **Google does not participate.** A `200` means the URL list was accepted, not that the URL was indexed. |
| Host eligibility | The host must be verified by the search engine for IndexNow to accept submissions; that verification is external and cannot be automated from here. |

Blocked acceptance: a `200` from `api.indexnow.org` for ≤50 real URLs of a verified host, plus the key file being
fetchable from that host.

## 5. Secret storage for per-website provider credentials (M10)

| Variable | Value / how to obtain |
|---|---|
| `RANKMADAR_INTEGRATIONS_KEY` | base64, **32 bytes**: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Encrypts the vault entries (`gsc_service_account`, `psi_api_key`, `indexnow_key`). |

Without it the vault is unavailable and only process-wide env credentials work. Rotating it makes existing vault
entries unreadable by design (they are re-entered, not recovered).

## 6. Rules that apply to every provider

1. **Never commit a value.** The scanner (`scripts/secret-scan.mjs`) refuses PEM private-key blocks, GitHub tokens
   (`ghp_`…), `sk-…` API keys, AWS key ids, Slack/Stripe tokens, npm tokens and any `.env` file that is not
   `.env.example`. CI additionally runs gitleaks over the full history.
2. **Never paste a value into an issue, a document, a log or a commit message.** Error messages from this code name the
   variable (`GITHUB_APP_PRIVATE_KEY is not valid PEM`), never the value.
3. **Credentials are read at start-up, not per request.** A missing credential produces `needs_credentials` with the
   exact `missing` list — never a zero-filled report and never a fabricated number.
4. **One sandbox per provider.** The acceptance runs are meant to be repeatable; use throwaway repositories, a
   dedicated GSC property, and a dedicated IndexNow key.
5. **No tier/licence/entitlement logic is involved.** These variables enable *capability*, not *licensing* — see
   `docs/CAPABILITIES.md`.
