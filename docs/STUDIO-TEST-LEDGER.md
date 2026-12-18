# Studio workstream — acceptance test ledger

One run, one reporter, every spec file in the repository, every test title, and the status the
runner reported for it. No test is skipped, filtered or retried in this run (`retries: 0`,
`forbidOnly: true` in `dashboard/playwright.config.ts`).

## What was run

| | |
| --- | --- |
| commit | `dcb9568` (`dcb9568342289ecf9e827e433519955b2f29c30e`) on `hermes/studio-4-entry` |
| command | `npm run test:acceptance` in `dashboard/` — the product's own script, unchanged |
| expands to | `playwright test --config playwright.config.ts` |
| reporter | `list` (the single reporter configured in `playwright.config.ts`) |
| workers | 1, `fullyParallel: false`, `retries: 0` |
| project | chromium, 1440×900, locale `ar-EG` |
| host | Windows, node v24.14.0, @playwright/test 1.66.0 |
| fixture | `global-setup.ts` provisions `E:/tmp/uif3-data` + four disposable site copies on port 4491 |

## Totals

| status | count |
| --- | --- |
| passed | 60 |
| failed | 0 |
| skipped | 0 |
| **total** | **60** |

The runner's own summary line for this run was `60 passed` — the enumeration
below agrees with it file by file: 60 declared, 60 listed, 0 missing.

## Every test, in the order it ran

### `dashboard/tests/acceptance/01-auth.spec.ts` — 4 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 1 | 10 | authentication › an unauthenticated visitor is rejected and redirected to sign-in | pass | 976ms |
| 2 | 25 | authentication › the session comes from POST /api/v1/auth/login and the token stays in an HttpOnly cookie | pass | 649ms |
| 3 | 55 | authentication › signing out revokes the session on the server, not just in the UI | pass | 1.3s |
| 4 | 73 | authentication › the sign-out dialog signs out and the protected screen is refused afterwards | pass | 1.2s |

### `dashboard/tests/acceptance/02-shell.spec.ts` — 7 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 5 | 27 | direction, theme, responsiveness › Arabic renders right-to-left and English renders left-to-right | pass | 895ms |
| 6 | 60 | direction, theme, responsiveness › light and dark are computed themes, not a class name | pass | 869ms |
| 7 | 81 | direction, theme, responsiveness › no screen overflows horizontally at 1440px | pass | 1.4s |
| 8 | 97 | direction, theme, responsiveness › no screen overflows horizontally at 390px | pass | 1.0s |
| 9 | 120 | direction, theme, responsiveness › the header switches change the document, not just a cookie | pass | 1.4s |
| 10 | 139 | direction, theme, responsiveness › the selector lists every website of the organization and switching changes the data | pass | 1.1s |
| 11 | 164 | direction, theme, responsiveness › page selection is searchable | pass | 1.2s |

### `dashboard/tests/acceptance/03-editor.spec.ts` — 5 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 12 | 47 | editor: keyphrases, synonyms, scores, H1, counters › scores, multiple keyphrases and synonym chips are real analysis output | pass | 1.8s |
| 13 | 87 | editor: keyphrases, synonyms, scores, H1, counters › H1 detection is good where the file has an h1 and warns where it has none | pass | 704ms |
| 14 | 102 | editor: keyphrases, synonyms, scores, H1, counters › a save persists through the API, survives a reload, and changes the store on disk | pass | 815ms |
| 15 | 135 | editor: keyphrases, synonyms, scores, H1, counters › revision restoration brings back the earlier values | pass | 1.1s |
| 16 | 166 | editor: keyphrases, synonyms, scores, H1, counters › the editor is also readable left-to-right in English | pass | 506ms |

### `dashboard/tests/acceptance/04-html-write.spec.ts` — 1 test

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 17 | 24 | the product rewrites the HTML file on disk › saving through the plugin server changes the file and keeps a .bak of the original | pass | 493ms |

### `dashboard/tests/acceptance/05-sections.spec.ts` — 15 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 18 | 40 | connected sections render the real data › dashboard: totals, every readable website and the response timestamp | pass | 633ms |
| 19 | 58 | connected sections render the real data › websites: the inventory rows and their page counters | pass | 499ms |
| 20 | 73 | connected sections render the real data › pages: the stored pages of the selected website | pass | 496ms |
| 21 | 81 | connected sections render the real data › page detail: the stored metadata, the resolved values and the stored scores | pass | 522ms |
| 22 | 98 | connected sections render the real data › revisions: the page history is listed with its versions | pass | 455ms |
| 23 | 121 | connected sections render the real data › editor entry screen carries the selected site and links to the real editor | pass | 428ms |
| 24 | 129 | connected sections render the real data › settings: interface preferences and the website record | pass | 481ms |
| 25 | 139 | connected sections render the real data › about: the availability table lists every nav section honestly | pass | 504ms |
| 26 | 162 | connected sections render the real data › technical and schema render stored page data | pass | 953ms |
| 27 | 188 | connected sections render the real data › the sections that are built but not in the sidebar still render honestly | pass | 1.4s |
| 28 | 212 | honest states: empty, loading, failure, forbidden › the empty website shows an empty state, not invented rows | pass | 840ms |
| 29 | 222 | honest states: empty, loading, failure, forbidden › a slow inventory shows the loading state | pass | 2.7s |
| 30 | 237 | honest states: empty, loading, failure, forbidden › a failed inventory call is an error panel, never an empty table | pass | 4.5s |
| 31 | 248 | honest states: empty, loading, failure, forbidden › another tenant opening this website gets a refusal panel, not an empty table | pass | 544ms |
| 32 | 267 | honest states: empty, loading, failure, forbidden › every sidebar entry is honest: it navigates to a real screen or it is explicitly disabled | pass | 562ms |

### `dashboard/tests/acceptance/06-isolation.spec.ts` — 4 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 33 | 21 | the other tenant sees only its own data › its inventory holds one website and none of the first tenant's | pass | 700ms |
| 34 | 37 | the other tenant sees only its own data › it cannot read the first tenant's pages, by id or by direct request | pass | 566ms |
| 35 | 71 | a read-only role gets the server's 403 in the UI › the viewer sees only its own website | pass | 258ms |
| 36 | 77 | a read-only role gets the server's 403 in the UI › analysis and save are refused with 403, and nothing is written | pass | 2.3s |

### `dashboard/tests/acceptance/07-integrations.spec.ts` — 4 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 37 | 16 | external integrations without credentials › the integrations screen shows a setup state, never an invented metric | pass | 1.2s |
| 38 | 39 | external integrations without credentials › the status endpoint reports needs_credentials with a null value for every unconfigured provider | pass | 109ms |
| 39 | 61 | external integrations without credentials › every credentialed read answers 409 needs_credentials and no rows | pass | 113ms |
| 40 | 80 | external integrations without credentials › robots.txt and sitemap.xml are the real documents built from the stored pages | pass | 94ms |

### `dashboard/tests/acceptance/08-integration-sections.spec.ts` — 5 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 41 | 44 | integration sections show what is missing, never a number › reports: needs credentials, and says out loud that no number is rendered | pass | 586ms |
| 42 | 54 | integration sections show what is missing, never a number › redirects: the 501 stub is shown as an unimplemented API, not as "no rules" | pass | 576ms |
| 43 | 67 | integration sections show what is missing, never a number › google search console: names the missing service account, no metric | pass | 551ms |
| 44 | 80 | integration sections show what is missing, never a number › indexnow: names the missing key and keeps submit disabled behind it | pass | 556ms |
| 45 | 91 | integration sections show what is missing, never a number › github app: not configured, zero installations, and no token anywhere on screen | pass | 1.3s |

### `dashboard/tests/acceptance/09-studio.spec.ts` — 5 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 46 | 27 | content studio › the inspector resizes with the keyboard inside 300px and 45% | pass | 797ms |
| 47 | 61 | content studio › focus mode hides the navigation and the inspector and restores them | pass | 829ms |
| 48 | 82 | content studio › findings render problems → improvements → good, each expandable with its facts | pass | 1.6s |
| 49 | 112 | content studio › Arabic is RTL and English is LTR in the same studio screen | pass | 2.3s |
| 50 | 135 | content studio › publish posts the contract body and shows written, region and backup verbatim | pass | 1.1s |

### `dashboard/tests/acceptance/09-studio3.spec.ts` — 7 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 51 | 53 | image studio: library, filters, details, bulk › the filters are the server query: the list shrinks to exactly what the API returns | pass | 1.7s |
| 52 | 94 | image studio: library, filters, details, bulk › the details sheet opens with the image's real metadata, findings and write verdict | pass | 906ms |
| 53 | 131 | image studio: library, filters, details, bulk › a bulk item the server refuses shows the server reason and the pages that share it | pass | 3.7s |
| 54 | 174 | image studio: library, filters, details, bulk › the studio does not scroll sideways at 1440 or 390 | pass | 934ms |
| 55 | 239 | SEO assistant: appearance, scopes, groups › renders SEO and readability separately, and problems → improvements → good with real counts | pass | 2.3s |
| 56 | 298 | SEO assistant: appearance, scopes, groups › applying a suggestion changes the draft, not the store, and asks for a re-analysis | pass | 2.9s |
| 57 | 330 | SEO assistant: appearance, scopes, groups › when the analysis API is down the assistant says so instead of showing no problems | pass | 792ms |

### `dashboard/tests/acceptance/10-studio-entry.spec.ts` — 3 tests

| # | line | test | status | time |
| --- | --- | --- | --- | --- |
| 58 | 58 | studio entry from the pages list › every row carries a «تحرير» action that points at the studio, and the row keeps its height | pass | 2.5s |
| 59 | 129 | studio entry from the pages list › clicking «تحرير» on the first row opens the Content Studio for that page | pass | 2.1s |
| 60 | 157 | studio entry from the pages list › the row action is reachable with the keyboard and Enter opens the studio | pass | 2.8s |

## Why the workstreams saw 45, 50 and 52

The three numbers are not three environments and not three degrees of flakiness. They are three
different sets of spec files, because each workstream branched from a different point and carried
only its own studio spec. Counted from git, not from memory — `git show <branch>:<file>` for every
`dashboard/tests/acceptance/*.spec.ts`, counting top-level `test(` declarations (no spec in this
repository uses `test.skip`/`test.fixme`, and none of these three branches contains a skipped test):

| branch | head | spec files | tests | what the count is |
| --- | --- | --- | --- | --- |
| `hermes/studio-2-publish` | `d222ee9` | 8 | **45** | STUDIO-2 (publish): 01-auth=4, 02-shell=7, 03-editor=5, 04-html-write=1, 05-sections=15, 06-isolation=4, 07-integrations=4, 08-integration-sections=5 |
| `hermes/studio-1-ui` | `f4f2266` | 9 | **50** | STUDIO-1 (studio route): 01-auth=4, 02-shell=7, 03-editor=5, 04-html-write=1, 05-sections=15, 06-isolation=4, 07-integrations=4, 08-integration-sections=5, 09-studio=5 |
| `hermes/studio-3-assets` | `99569d2` | 9 | **52** | STUDIO-3 (images + assistant): 01-auth=4, 02-shell=7, 03-editor=5, 04-html-write=1, 05-sections=15, 06-isolation=4, 07-integrations=4, 08-integration-sections=5, 09-studio3=7 |
| `studio` (merge, before this commit) | `5399386` | 10 | **57** | merged studio, before this commit: 01-auth=4, 02-shell=7, 03-editor=5, 04-html-write=1, 05-sections=15, 06-isolation=4, 07-integrations=4, 08-integration-sections=5, 09-studio=5, 09-studio3=7 |
| `hermes/studio-4-entry` (this commit) | `dcb9568` | 11 | **60** | adds `10-studio-entry` = 3 |

The arithmetic, and nothing else:

- **45** = the eight specs that every branch shares (`01`…`08`): 4+7+5+1+15+4+4+5 = 45.
- **50** = 45 + `09-studio.spec.ts` (5 tests). That file exists only on `hermes/studio-1-ui`.
- **52** = 45 + `09-studio3.spec.ts` (7 tests). That file exists only on `hermes/studio-3-assets`.
- **57** = 45 + 5 + 7 on the merged `studio` branch, where both studio specs are present.
- **60** = 57 + 3: this commit adds `10-studio-entry.spec.ts` (the «تحرير» entry journey).

Proof that no other mechanism is hiding in the difference: all three branches use the same
`playwright.config.ts` (`workers: 1`, `retries: 0`, same port 4491, same disposable data dir), the
same `global-setup.ts`/`provision.mjs` and the same fixtures — a branch that lacked them would not
report fewer tests, it would fail at `state()` with `acceptance state missing — global setup did not
run`. A smaller *reported* count can only come from fewer `test(` declarations on disk, which is
what the table above measures. (`testDir: './tests/acceptance'` + `testMatch: /.*\.spec\.ts$/`, so
file presence is the whole story.)

### This commit produces 60 tests: 60 passed, 0 failed, 0 skipped

Two things were red on the way to that number, and neither was worked around:

1. **`02-shell › no screen overflows horizontally at 390px`** caught a real defect in this
   workstream's own change. The visually hidden column header was an absolutely positioned
   `sr-only` span with no positioned ancestor, so it was laid out against the initial containing
   block at the far end of the (now 700px) table and widened the document to 705px at a 390px
   viewport. The fix is in the page (`relative` on the scroll container), not in the test — the
   existing assertion is untouched and now passes.
2. **`09-studio3` image-studio pair** failed on the fixture, not the product: the suite copies
   `E:/youst-demo/site` and the studio spec needs a site whose pages declare three images with one
   shared by two pages. `E:/youst-demo/site/products/index.html` is itself a Content Studio publish
   target, and a publish into the demo during this workstream replaced its body — the page went
   from 3 images (`products/index.html.bak`, 2872 bytes) to 1 (`index.html`, 1913 bytes, body
   marked *Published from the Content Studio*), leaving the site at `images: 2` and no file
   referenced twice. `provision.mjs` now writes the three references on the page it fabricates
   itself and throws with an explanation if the demo's shared file disappears. The spec's
   assertions are unchanged.

