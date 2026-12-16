/**
 * Keyphrase Distribution in the real editor - ten cases, two languages, five states.
 *
 * A managed Chromium, a server started by the same job, and synthetic credentials: nothing here
 * depends on the owner's browser, a saved profile, or an injected session. Content is typed into
 * the editor's own textarea and the verdict is read from the rendered DOM, so a mocked analysis
 * response cannot satisfy these assertions.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const EMAIL = 'pw@rankmadar.test';
const PASS = 'Quartz-Orbit-9n!v';
const EVIDENCE = path.join('artifacts', 'evidence');

const EN = 'The plant ships certified containers to bottlers across Europe every week, and each batch is audited before it leaves the warehouse in Alexandria, with the record travelling with the goods.';
const AR = 'المصنع يورّد عبوات معتمدة إلى أوروبا، وكل دفعة تُراجَع قبل الشحن من الإسكندرية، ويُحفظ سجل المراجعة مع البضاعة حتى يمكن تتبع كل شحنة.';

const doc = (para, kp, hits, n = 8) =>
  Array.from({ length: n }, (_, i) => (i < hits ? kp + ' ' : '') + `Line ${i} - ${para}`).join('\n\n');
const sparse = (para) => Array.from({ length: 7 }, (_, i) => `Other ${i} - ${para}`).join('\n\n');

const CASES = {
  en: [
    { state: 'even', content: doc(EN, 'PET bottles', 6), keyphrase: 'PET bottles' },
    { state: 'uneven', content: doc(EN, 'PET bottles', 2), keyphrase: 'PET bottles' },
    { state: 'concentrated', content: doc(EN, 'PET bottles', 6, 1) + '\n\n' + sparse(EN), keyphrase: 'PET bottles' },
    { state: 'missing', content: doc(EN, '', 0), keyphrase: 'recycling' },
    { state: 'not_applicable', content: 'PET bottles are shipped.\n\nShort.', keyphrase: 'PET bottles' },
  ],
  ar: [
    { state: 'even', content: doc(AR, 'زجاجات بلاستيكية', 6), keyphrase: 'زجاجات بلاستيكية' },
    { state: 'uneven', content: doc(AR, 'زجاجات بلاستيكية', 2), keyphrase: 'زجاجات بلاستيكية' },
    { state: 'concentrated', content: doc(AR, 'زجاجات بلاستيكية', 6, 1) + '\n\n' + sparse(AR), keyphrase: 'زجاجات بلاستيكية' },
    { state: 'missing', content: doc(AR, '', 0), keyphrase: 'تعبئة' },
    { state: 'not_applicable', content: 'زجاجات بلاستيكية تُشحن.\n\nقصير.', keyphrase: 'زجاجات بلاستيكية' },
  ],
};

test.beforeAll(async ({ request }) => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const setup = await request.post('/api/v1/auth/setup', {
    data: { email: EMAIL, password: PASS, orgName: 'PW', website: { name: 'PW', baseUrl: 'https://pw.test' } },
  });
  expect([201, 409]).toContain(setup.status());

  // The seed script created the account, the website and the analysed page.
});

async function openEditor(page, lang = 'en') {
  // The session comes from the setup project; this only opens the editor in the case's language.
  await page.goto('/editor?lang=' + lang);
  await expect(page.locator('#ye-content'), 'the editor must be reachable').toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#ye-keyphrase')).toBeVisible();
  await expect(page.locator('#ye-scores')).toBeVisible();
}


/**
 * Type into a field and confirm the value stuck.
 *
 * The editor loads the stored record shortly after it mounts, and a fill that lands before that
 * load is silently replaced by the record's own content — which is how "uneven" became "even" in
 * CI while passing locally. Re-filling until the value is ours removes the race instead of hiding
 * it behind a longer sleep.
 */
async function typeInto(page, selector, value) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.fill(selector, value);
    if ((await page.inputValue(selector)) === value) return;
    await page.waitForTimeout(250);
  }
  throw new Error(`${selector} would not keep the requested value`);
}

for (const [lang, cases] of Object.entries(CASES)) {
  test.describe(`${lang.toUpperCase()} editor`, () => {
    test.beforeEach(async ({ page }) => {
      const logs = [];
      page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
      page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
      page.youstLogs = logs;
      await openEditor(page, lang);
    });

    for (const c of cases) {
      test(`${c.state}`, async ({ page }) => {
        await typeInto(page, '#ye-content', c.content);
        await typeInto(page, '#ye-keyphrase', c.keyphrase);

        const finding = page.locator('[data-finding=keyphraseDistribution]');
        await expect(finding).toHaveCount(1);
        await expect(finding).toHaveAttribute('data-state', c.state);
        await expect(finding).toHaveAttribute('data-engine', 'rust-wasm');

        const metrics = finding.locator('[data-el=dist-metrics]');
        if (c.state === 'not_applicable') {
          await expect(metrics).toHaveText(/N\/A|غير قابل للتقييم/);
        } else {
          await expect(metrics).toHaveText(/\d+\/100 · \d+\/\d+/);
        }

        const advice = (await finding.locator('.ye-text').innerText()).trim();
        expect(advice.length).toBeGreaterThan(10);
        if (lang === 'ar') expect(advice).toMatch(/[\u0600-\u06FF]/);
        else expect(advice).toMatch(/[A-Za-z]/);
        expect(advice).not.toMatch(/yoast|yoa\.st/i);

        const dir = await page.evaluate(() => getComputedStyle(document.body).direction);
        expect(dir).toBe(lang === 'ar' ? 'rtl' : 'ltr');

        const seoText = await page.locator('#ye-scores').innerText();
        expect(seoText).toMatch(/\d{1,3}/);

        await page.screenshot({ path: path.join(EVIDENCE, lang + '-' + c.state + '.png') });
        fs.writeFileSync(path.join(EVIDENCE, lang + '-' + c.state + '.json'), JSON.stringify({
          lang, state: c.state, keyphrase: c.keyphrase, advice, metrics: await metrics.innerText(),
          direction: dir, seoScores: seoText, console: page.youstLogs,
        }, null, 2));
      });
    }



    test('content and metadata findings render from the Rust engine', async ({ page }) => {
      await typeInto(page, '#ye-content', doc(EN, 'PET bottles', 8));
      await typeInto(page, '#ye-keyphrase', 'PET bottles');
      if (await page.locator('#ye-title').count()) await typeInto(page, '#ye-title', 'PET bottles for export to Europe');
      if (await page.locator('#ye-description').count()) await typeInto(page, '#ye-description', 'Food-grade PET bottles made in Egypt for European bottlers with full traceability from the line to the dock.');

      const rows = page.locator('[data-finding=content]');
      await expect(rows.first()).toBeVisible();
      for (const id of ['title', 'description', 'contentLength', 'h1', 'readability']) {
        await expect(page.locator(`[data-finding=content][data-assessment="${id}"]`)).toHaveCount(1);
      }
      // Every row carries its source, and none carries third-party branding.
      for (const row of await rows.all()) {
        await expect(row).toHaveAttribute('data-engine', 'rust-wasm');
        const text = await row.innerText();
        expect(text).not.toMatch(/yoast|yoa\.st/i);
      }
      // Data the editor cannot supply must not be reported as a defect.
      for (const id of ['images', 'links']) {
        const row = page.locator(`[data-finding=content][data-assessment="${id}"]`);
        if (await row.count()) {
          await expect(row).toHaveAttribute('data-state', 'needs_site');
          await expect(row).toHaveAttribute('data-informational', '1');
        }
      }
      const site = page.locator('[data-finding=content][data-assessment="siteWideChecks"]');
      await expect(site).toHaveAttribute('data-state', 'needs_site');
      await expect(site).toHaveAttribute('data-informational', '1');
      await page.screenshot({ path: path.join(EVIDENCE, `${lang}-content-assessments.png`) });
    });

    test('the keyphrase group renders its diagnostics', async ({ page }) => {
      await typeInto(page, '#ye-content', doc(EN, 'PET bottles', 6));
      await typeInto(page, '#ye-keyphrase', 'PET bottles');
      const row = page.locator('[data-finding=keyphrase]').first();
      await expect(row).toBeVisible();
      await expect(row).toHaveAttribute('data-state', 'even');
      await expect(row).toHaveAttribute('data-length', 'good');
      const checks = await row.locator('[data-el=kp-checks]').innerText();
      // The row labels follow the interface language.
      expect(checks).toMatch(/title|headings|slug|العنوان|العناوين/);
      // The distribution finding stays a single row; the group rows are a different attribute.
      await expect(page.locator('[data-finding=keyphraseDistribution]')).toHaveCount(1);
      await page.screenshot({ path: path.join(EVIDENCE, 'en-keyphrase-group.png') });
    });

    test('content and keyphrase changes are re-analysed in one session', async ({ page }) => {
      const finding = page.locator('[data-finding=keyphraseDistribution]');
      await typeInto(page, '#ye-content', doc(EN, 'PET bottles', 6));
      await typeInto(page, '#ye-keyphrase', 'PET bottles');
      await expect(finding).toHaveAttribute('data-state', 'even');
      await typeInto(page, '#ye-content', doc(EN, '', 0));
      await typeInto(page, '#ye-keyphrase', 'recycling');
      await expect(finding).toHaveAttribute('data-state', 'missing');
    });
  });
}

test.describe('multiple keyphrases in the editor', () => {
  test('enter, analyse, save, reload and restore', async ({ page }) => {
    await openEditor(page, 'en');
    await typeInto(page, '#ye-content', doc(EN, 'PET bottles', 8));
    await typeInto(page, '#ye-keyphrase', 'PET bottles');
    await typeInto(page, '#ye-keyphrases', 'bottling line | filling, line\npackaging supplier');

    // The group analysis includes the primary plus both extras.
    await expect(page.locator('[data-finding=keyphrase]')).toHaveCount(3, { timeout: 30_000 });
    await expect(page.locator('[data-finding=keyphrase][data-kp="packaging supplier"]')).toHaveCount(1);
    await expect(page.locator('[data-finding=keyphrase][data-kp="bottling line"]')).toHaveCount(1);
    await page.screenshot({ path: path.join(EVIDENCE, 'en-multiple-keyphrases.png') });

    // Save, then reload from the server: the list must come back with its synonyms.
    await page.locator('[data-action=save]').first().click();
    await expect(page.locator('[data-el=status]')).not.toHaveText(/saving/i, { timeout: 30_000 });
    await page.reload();
    await expect(page.locator('#ye-content')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#ye-keyphrases')).toHaveValue(/bottling line \| filling, line/);
    await expect(page.locator('#ye-keyphrases')).toHaveValue(/packaging supplier/);

    // Edit the extras and confirm the analysis follows the edit.
    await typeInto(page, '#ye-keyphrases', 'packaging supplier | supplier, vendor');
    await expect(page.locator('[data-finding=keyphrase][data-kp="packaging supplier"]')).toHaveCount(1);
    await page.locator('[data-action=save]').first().click();
    await expect(page.locator('[data-el=status]')).not.toHaveText(/saving/i, { timeout: 30_000 });
    await page.reload();
    await expect(page.locator('#ye-keyphrases')).toHaveValue(/packaging supplier \| supplier, vendor/);
    await page.screenshot({ path: path.join(EVIDENCE, 'en-multiple-keyphrases-restored.png') });
  });
});
