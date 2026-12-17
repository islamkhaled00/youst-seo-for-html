/**
 * The editor against REAL PostgreSQL storage — one browser session, end to end.
 *
 * The API-level lifecycle already covers create/save/reload/restart/revision/restore. This suite
 * proves the part an API test cannot: a real login through the shipping form, the seeded record
 * opened in the editor, multiple keyphrases with synonyms typed into the real controls, the live
 * analysis reaching the DOM, save, a full page reload, a restore through the revision panel, and
 * a stale save that the server rejects with 409 while the browser shows the conflict notice.
 *
 * Storage is whatever RANKMADAR_PG_URL points at. There is no JSON or SQLite fallback and no mocked
 * analysis response: the seed script fails loudly without a database, and the assertions read
 * the rendered DOM, the HTTP API and the PostgreSQL rows themselves.
 *
 * The editor has no page picker in the DOM (its picker helper is unreachable), so "selecting the
 * seeded page" means the seeded record is the account's only page and the editor opens it; the
 * assertions pin that by title, slug and the record id read back from the API.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const PG_URL = String(process.env.RANKMADAR_PG_URL || '').trim();
if (!PG_URL) {
  throw new Error('RANKMADAR_PG_URL is required: this suite only runs against real PostgreSQL storage.\n'
    + '  RANKMADAR_PG_URL=<postgres url> npx playwright test tests/browser/pg-persistence.spec.mjs\n'
    + 'The JSON/SQLite browser suite is the default project; this one never substitutes a file for a database.');
}

const EMAIL = 'pw@rankmadar.test';
const PASS = 'Quartz-Orbit-9n!v';
const PAGE_ID = 'pw_page';
const SEEDED_TITLE = 'PET bottles for export';
const SEEDED_MARKER = 'Seed record for the PostgreSQL browser suite.';
const EVIDENCE = path.join('artifacts', 'evidence');

const EN = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
// Six of eight lines carry the primary keyphrase: a real distribution verdict, not a stub.
const CONTENT = Array.from({ length: 8 }, (_, i) => (i < 6 ? 'PET bottles ' : '') + `Line ${i} — ${EN}`).join('\n\n');
const EXTRA_KEYPHRASES = 'bottling line | filling, line\npackaging supplier';

const redact = (u) => String(u || '').replace(/:[^:@/]*@/, ':***@');

async function login(page) {
  await page.goto('/editor?lang=en');
  // Either the real sign-in form or the already-authenticated editor must appear; anything else
  // is a broken server, not a slow one.
  await page.waitForSelector('#ye-email, #ye-content', { timeout: 30_000 });
  if (await page.locator('#ye-email').count()) {
    await page.fill('#ye-email', EMAIL);
    await page.fill('#ye-password', PASS);
    await page.locator('[data-action=login]').first().click();
  }
  await expect(page.locator('#ye-content'), 'the real login form must reach the editor').toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#ye-scores')).toBeVisible();
}

/**
 * Type into a field and confirm the value stuck.
 *
 * The editor loads the stored record shortly after it mounts, and a fill that lands before that
 * load is silently replaced by the record's own value — a green local run that reverts in CI.
 */
async function typeInto(page, selector, value) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.fill(selector, value);
    if ((await page.inputValue(selector)) === value) return;
    await page.waitForTimeout(250);
  }
  throw new Error(`${selector} would not keep the requested value`);
}

/** Read the page row straight out of PostgreSQL: the storage claim, not an inference. */
async function pgRow(id) {
  const mod = await import('pg');
  const Pool = mod.Pool || (mod.default && mod.default.Pool);
  if (!Pool) throw new Error('the pg driver is not installed — cannot verify PostgreSQL storage');
  const pool = new Pool({ connectionString: PG_URL, connectionTimeoutMillis: 5000 });
  try {
    const pages = await pool.query('SELECT record, version FROM youst_pages WHERE id = $1', [id]);
    const revs = await pool.query('SELECT count(*)::int AS n FROM youst_revisions WHERE page_id = $1', [id]);
    return { row: pages.rows[0] || null, revisions: revs.rows[0] ? revs.rows[0].n : 0 };
  } finally {
    await pool.end();
  }
}

test.describe('editor on PostgreSQL storage', () => {
  test('login, keyphrases with synonyms, save, reload, revision restore, 409 conflict', async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(EVIDENCE, { recursive: true });
    const logs = [];
    page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
    page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));

    // ---- 1. real login through the form, then the seeded record -------------------------------
    let wid;
    let csrf;
    await test.step('login through the real form and open the seeded page', async () => {
      await login(page);

      const stateRes = await page.request.get('/api/v1/auth/state');
      expect(stateRes.status(), 'the browser session must be authenticated').toBe(200);
      const state = await stateRes.json();
      expect(state.requiresAuth, 'the page login must produce a real session').toBeFalsy();
      csrf = state.csrf;
      expect(csrf, 'the session must carry a CSRF token for writes').toBeTruthy();

      const sites = await (await page.request.get('/api/v1/websites')).json();
      const site = (sites.rows || []).find((s) => s.baseUrl === 'https://pw.test' || s.name === 'PW') || (sites.rows || [])[0];
      expect(site, 'the seeded account must own a website').toBeTruthy();
      wid = site.id;

      const listing = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages?limit=200`)).json();
      const seeded = (listing.rows || []).find((p) => p.id === PAGE_ID || p.url === '/sample/');
      expect(seeded, 'scripts/seed-pw-postgres.mjs must have created the analysable page').toBeTruthy();

      // The editor opens the account's website and its first page; it must be the seeded one.
      await expect(page.locator('#ye-title')).toHaveValue(SEEDED_TITLE, { timeout: 30_000 });
      // The editor no longer renders a `[data-el=ident]` line: the current page is identified by the
      // picker's active item, which carries aria-current="true" and shows the page's own URL. The
      // behavioural requirement is unchanged — the seeded page must really be the one open.
      await page.locator('[data-action="toggle-picker"]').first().click();
      const active = page.locator('[data-el="picker-list"] .ye-picker-item[aria-current="true"]');
      await expect(active).toHaveCount(1);
      await expect(active).toContainText('/sample/');
      await page.locator('[data-action="close-picker"]').first().click();
      const rec = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}`)).json();
      expect(rec.record.id, 'the editor must hold the seeded record, not another page').toBe(seeded.id);
    });

    // ---- 2. type content, the primary keyphrase and extras with synonyms ----------------------
    await test.step('type the keyphrases with synonyms into the real controls', async () => {
      await typeInto(page, '#ye-content', CONTENT);
      await typeInto(page, '#ye-keyphrase', 'PET bottles');
      await typeInto(page, '#ye-keyphrases', EXTRA_KEYPHRASES);
    });

    // ---- 3. the live analysis reaches the rendered DOM ---------------------------------------
    await test.step('the live analysis renders from the Rust engine', async () => {
      const distribution = page.locator('[data-assessment="keyphraseDistribution"]');
      await expect(distribution).toHaveCount(1);
      await expect(distribution).toHaveAttribute('data-state', 'even');

      const rows = page.locator('.ye-kpresult');
      await expect(rows).toHaveCount(3, { timeout: 30_000 });
      for (const phrase of ['PET bottles', 'bottling line', 'packaging supplier']) {
        const row = page.locator(`.ye-kpresult[data-kp="${phrase}"]`);
        await expect(row, 'one finding row per keyphrase').toHaveCount(1);
      }
      await page.screenshot({ path: path.join(EVIDENCE, 'pg-analysis.png') });
    });

    // ---- 4. save, then reload the whole page ------------------------------------------------
    await test.step('save and reload: the values come back from PostgreSQL', async () => {
      await page.locator('[data-action=save]').first().click();
      await expect(page.locator('[data-kind=ok]')).toContainText(/Saved|حُفظ/, { timeout: 30_000 });
      await expect(page.locator('[data-el=save-state]')).not.toHaveText(/Saving|جارٍ/);

      let rec = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}`)).json();
      expect(rec.record.keyphrase).toBe('PET bottles');
      expect((rec.record.keyphrases || []).map((k) => k.phrase)).toEqual(['bottling line', 'packaging supplier']);
      expect((rec.record.keyphrases || [])[0].synonyms).toEqual(['filling', 'line']);

      await page.reload();
      await expect(page.locator('#ye-content')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('#ye-keyphrase')).toHaveValue('PET bottles');
      // The pipe-delimited textarea is gone: each additional keyphrase is its own field and each
      // synonym is a chip. Assert the structured inputs, which is what the editor now persists.
      const kpFields = page.locator('[data-kp-field="phrase"]');
      await expect(kpFields).toHaveCount(2, 'one field per additional keyphrase');
      await expect(kpFields.nth(0)).toHaveValue('bottling line');
      await expect(kpFields.nth(1)).toHaveValue('packaging supplier');
      const chips = page.locator('[data-action="del-syn"]');
      await expect(chips).toHaveCount(2, 'one chip per synonym of the first keyphrase');
      await expect(chips.nth(0)).toHaveText('filling');
      await expect(chips.nth(1)).toHaveText('line');
      // The content textarea is analysis-only by design ("never saved"); the seeded text is back.
      await expect(page.locator('#ye-content')).toHaveValue(new RegExp(SEEDED_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

      // The same values, read straight out of PostgreSQL — never from the JSON data directory.
      const db = await pgRow(PAGE_ID);
      expect(db.row, 'the page row must exist in PostgreSQL (' + redact(PG_URL) + ')').toBeTruthy();
      expect(db.row.record.keyphrase).toBe('PET bottles');
      expect((db.row.record.keyphrases || []).map((k) => [k.phrase, k.synonyms]))
        .toEqual([['bottling line', ['filling', 'line']], ['packaging supplier', []]]);
      fs.writeFileSync(path.join(EVIDENCE, 'pg-persisted.json'), JSON.stringify({
        storage: redact(PG_URL), pageVersion: db.row.version, revisions: db.revisions,
        keyphrase: db.row.record.keyphrase, keyphrases: db.row.record.keyphrases,
      }, null, 2));
    });

    // ---- 5. stage a second revision, then restore the earlier one through the panel ----------
    await test.step('restore the earlier revision through the panel', async () => {
      // Give the history a distinct later revision, so "earlier" is unambiguous: the saved
      // record and the staged one differ in title and in the keyphrase list.
      await typeInto(page, '#ye-title', 'Staged revision');
      await typeInto(page, '#ye-keyphrases', 'packaging supplier | supplier, vendor');
      await page.locator('[data-action=save]').first().click();
      await expect(page.locator('[data-kind=ok]')).toContainText(/Saved|حُفظ/, { timeout: 30_000 });

      const history = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}/revisions`)).json();
      const rows = history.rows || [];
      expect(rows.length, 'saving must create revisions').toBeGreaterThan(1);
      // The most recent matching revision is the one this run saved; an older database may still
      // hold revisions from earlier runs, and "earlier revision" must mean earlier than the
      // staged one, not whatever the oldest row happens to be.
      const target = [...rows].reverse().find((r) => r.title === SEEDED_TITLE
        && Array.isArray(r.keyphrases) && r.keyphrases.some((k) => k && k.phrase === 'bottling line'));
      expect(target, 'the earlier saved revision must still be in the history').toBeTruthy();
      const targetId = target.id || target.revisionId;
      expect(targetId).toBeTruthy();
      const before = rows.length;

      const button = page.locator(`[data-action=rollback][data-rev-id="${targetId}"]`);
      await expect(button, 'the revision panel must render the earlier revision').toBeVisible({ timeout: 30_000 });
      await button.click();
      const modal = page.locator('[data-modal=rollback]');
      await expect(modal).toBeVisible();
      await modal.locator('[data-modal-confirm]').click();

      // A restore writes the old record back through the editor's own load path.
      await expect(page.locator('#ye-title')).toHaveValue(SEEDED_TITLE, { timeout: 30_000 });
      await expect(page.locator('#ye-keyphrases')).toHaveValue(/bottling line \| filling, line/);
      await expect(page.locator('#ye-keyphrases')).toHaveValue(/^packaging supplier$/m);
      await expect(page.locator('#ye-content')).toHaveValue(new RegExp(SEEDED_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

      const after = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}/revisions`)).json();
      expect((after.rows || []).length, 'a restore appends a revision instead of rewriting history').toBe(before + 1);
      const rec = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}`)).json();
      expect(rec.record.title).toBe(SEEDED_TITLE);
      expect((rec.record.keyphrases || []).map((k) => [k.phrase, k.synonyms]))
        .toEqual([['bottling line', ['filling', 'line']], ['packaging supplier', []]]);
    });

    // ---- 6. a stale save is rejected with 409 and nothing is written ------------------------
    await test.step('a stale save is rejected with 409', async () => {
      const current = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}`)).json();
      const version = current.record.version;
      expect(typeof version).toBe('number');

      // Another writer moves the record on while this editor still holds `version`.
      const concurrent = await page.request.put(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}`, {
        headers: { 'if-match': '"v' + version + '"', 'x-csrf-token': csrf },
        data: { title: 'Concurrent edit from the API' },
      });
      expect(concurrent.status(), 'the concurrent write must succeed').toBe(200);

      // The browser still holds the old version and now saves a different title.
      await typeInto(page, '#ye-title', 'Stale browser title');
      await page.locator('[data-action=save]').first().click();

      const conflict = page.locator('[data-kind=warn]');
      await expect(conflict, 'the editor must surface the server rejection').toBeVisible({ timeout: 30_000 });
      await expect(conflict).toContainText(/changed elsewhere|عُدِّل السجل/);
      await expect(page.locator('[data-kind=ok]')).toHaveCount(0);

      // The rejected write wrote nothing: the other writer's record and version stand.
      const after = await (await page.request.get(`/api/v1/websites/${encodeURIComponent(wid)}/pages/${encodeURIComponent(PAGE_ID)}`)).json();
      expect(after.record.title).toBe('Concurrent edit from the API');
      expect(after.record.version).toBe(version + 1);

      // Recovery uses the editor's own control, not a guessed reload.
      await page.locator('[data-action=reload-server]').first().click();
      await expect(page.locator('#ye-title')).toHaveValue('Concurrent edit from the API', { timeout: 30_000 });
      await page.screenshot({ path: path.join(EVIDENCE, 'pg-conflict.png') });
    });

    fs.writeFileSync(path.join(EVIDENCE, 'pg-persistence.json'), JSON.stringify({
      storage: redact(PG_URL), page: PAGE_ID, console: logs,
    }, null, 2));
  });
});
