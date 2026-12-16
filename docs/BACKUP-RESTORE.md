# BACKUP & RESTORE (tested runbook)

> **ملخص عربي:** النسخ الاحتياطي المنطقي عبر `rankmadar export` يعمل مع JSON وSQLite (مُختبر فعلياً)،
> والنسخ الفيزيائي (نسخ الملف) مُختبر أيضاً بمقارنة `sha256`. الاستعادة تُجرَّب دائماً في مجلد **جديد**
> أولاً، ثم `rankmadar verify`. الرجوع إلى مراجعة سابقة يتم بـ `rankmadar rollback --rev` ويُضاف كمراجعة
> جديدة — لا يُعاد كتابة التاريخ. PostgreSQL يعتمد على `pg_dump`/`pg_restore` وهو مُقيَّد بـ CI هنا.

Everything in this page was executed by `tests/m11-data-lifecycle.test.mjs` against real files and
real exit codes, on JSON and SQLite. PostgreSQL is documented but **not** executed locally (no
server reachable); it is covered by the `real postgres` CI job.

## 1. What is worth backing up

| Item | Where | Why | Backed up by |
|---|---|---|---|
| SEO store (JSON) | `<data>/rankmadar-seo.json` | the approved metadata, analyses, every revision | `rankmadar export` **and** file copy |
| SEO store (SQLite) | `<data>/seo.db` | same, in one file | `rankmadar export` **and** file copy |
| SEO store (PostgreSQL) | `$DATABASE_URL` | same, in the database | `pg_dump` |
| Identity | `<data>/identity/rankmadar-identity.json` | users, sessions, API key hashes | file copy |
| Installer inventory | `<app>/.rankmadar/manifest.json`, `config.json` | what the installer wrote, and the site config | file copy |
| Build output | `<app>/out/` | regenerable — do not back up as source of truth | — |
| Secrets | env file / vault | never backed up with data; re-create from the vault | — |

The identity file holds password *hashes* and session/API-key *hashes*, not secrets in the clear —
still sensitive: encrypt it in transit.

## 2. Logical backup — the portable one

```bash
mkdir -p backups
rankmadar export --store .rankmadar/data            --file backups/seo-$(date +%F).json
rankmadar export --store .rankmadar/data/seo.db     --file backups/seo-sqlite-$(date +%F).json
```

The dump is a single JSON document:

```json
{ "schemaVersion": 1, "exportedAt": "…", "site": {…}, "pages": { "<pageId>": {…} }, "revisions": [ … ] }
```

It contains every page record **and** its stored analysis (`analysis.engine === "rust-wasm"`), so a
restore does not require re-crawling the site. The lifecycle test asserts exactly that: two pages,
both analyses present, both `rust-wasm`.

## 3. Physical backup — when you want the bytes

Safe only when nothing is writing (stop the server or pause the build), because the adapters write
atomically per file but a copy taken mid-write is still a copy of a mid-write file.

```bash
systemctl stop rankmadar            # or: stop the CLI/build that writes
cp .rankmadar/data/rankmadar-seo.json   backups/rankmadar.$(date +%F).json
cp .rankmadar/data/seo.db           backups/seo.$(date +%F).db
cp .rankmadar/identity/rankmadar-identity.json backups/identity.$(date +%F).json
systemctl start rankmadar
sha256sum backups/*.$(date +%F).* > backups/$(date +%F).sha256
```

The test proves the copy is byte-identical (`sha256` equal) **and** that it opens as a store
(`rankmadar history --store <copy>` exits 0), not merely that the bytes exist.

## 4. Restore into a fresh directory — always rehearse

Never restore over a live store as the first attempt.

```bash
# 1. an empty target, outside the app
mkdir -p /var/lib/rankmadar-restore && ls -A /var/lib/rankmadar-restore     # must print nothing
rankmadar import --file backups/seo-2026-12-15.json --store /var/lib/rankmadar-restore
# → imported 2 records · merge

# 2. prove the content came back, not just the file
rankmadar export --store /var/lib/rankmadar-restore --file /tmp/after.json
node -e "const a=require('/tmp/after.json');console.log(Object.values(a.pages).map(p=>p.url+' '+p.analysis.engine).join('\n'))"

# 3. prove it agrees with the site you are serving
rankmadar verify --site out --store /var/lib/rankmadar-restore    # exit 0 = VERIFIED

# 4. only then swap the directory the server reads
systemctl stop rankmadar
mv /var/lib/rankmadar /var/lib/rankmadar.old && mv /var/lib/rankmadar-restore /var/lib/rankmadar
systemctl start rankmadar && node tools/release/ready.mjs --store /var/lib/rankmadar
```

`--mode replace` makes `rankmadar import` drop the current records first; the default is `merge`, which
never deletes anything. Both modes keep revisions.

**SQLite restores the same way** (`--store /var/lib/rankmadar-restore/seo.db`) and must answer
identically to the JSON restore — the test compares url/title/keyphrase/seo-score across the two
adapters and fails on any difference.

## 5. Roll back one page to a previous revision

Restoring a page is **not** a backup restore: it appends a revision and never rewrites history.

```bash
rankmadar history --page / --store .rankmadar/data
# r1a2b3 2026-12-15T… update cli  <pageId>  title,description

rankmadar rollback --page / --rev r1a2b3 --store .rankmadar/data
# rolled back / to r1a2b3 — as a new revision
```

* `--rev X` restores the record **as it was after revision X** (the state `X` produced).
* The rollback is itself a revision (`source: "rollback:<revId>"`), so a bad rollback is reversible.
* The test asserts the previous title is back, the revision count grew by exactly one, and the newest
  revision carries the rollback source.

## 6. PostgreSQL

```bash
pg_dump "$DATABASE_URL" --format=custom --file backups/rankmadar-$(date +%F).dump

# rehearse into a scratch database
createdb youst_restore_test
pg_restore --dbname youst_restore_test --no-owner --no-privileges backups/rankmadar-$(date +%F).dump
psql youst_restore_test -c 'select count(*) from youst_pages'

# cut over
pg_restore --clean --if-exists --dbname "$DATABASE_URL" backups/rankmadar-$(date +%F).dump
```

Status: **CI-bound in this session** — no PostgreSQL server was reachable on `127.0.0.1:5432`, so
these commands were not executed locally. `tools/release/ready.mjs --store postgres://…` reports
`store.state: "unreachable"` and exits 1 in that situation instead of pretending to be healthy.

## 7. Retention and drills

* Keep `daily` for 14 days, `weekly` for 8 weeks, `monthly` for 1 year; store them off the host.
* A backup is unverified until a restore has been rehearsed. Run the rehearsal in §4 monthly.
* Keep `release/MANIFEST.json` with the backups: a store restored into a *newer* release is migrated
  on first write, and `ready.mjs` reports `needs-upgrade` until that happens.
* After any restore, run `node tools/release/ready.mjs --store <target>` and require
  `schema.state === "current"` before sending traffic.

## 8. What `uninstall` does to data

`rankmadar-install --uninstall` removes only the files recorded in `.rankmadar/manifest.json` and keeps
`.rankmadar/data` (the store). `--uninstall --purge` removes the whole `.rankmadar` directory, data included.
Take a backup first; the lifecycle test asserts that a purge really does empty the store, and that
neither form touches the customer's `src/`, `package.json`, `README.md`, build output or `backups/`.
