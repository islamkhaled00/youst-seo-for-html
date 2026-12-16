/**
 * Log in once, through the real form, and reuse the session.
 *
 * Twelve tests each logging in tripped the application's login limiter (429) and made the last
 * case flaky. One real login, stored as browser state, keeps authentication honest without
 * hammering the endpoint.
 */
import { test as setup, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const EMAIL = 'pw@rankmadar.test';
const PASS = 'Quartz-Orbit-9n!v';
const STATE = path.join('artifacts', 'pw-auth.json');

setup('authenticate', async ({ page }) => {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  await page.goto('/editor?lang=en');
  if (await page.locator('#ye-email').count()) {
    await page.fill('#ye-email', EMAIL);
    await page.fill('#ye-password', PASS);
    await page.locator('[data-action=login]').first().click();
  }
  await expect(page.locator('#ye-content'), 'the real login form must reach the editor').toBeVisible({ timeout: 30_000 });
  await page.context().storageState({ path: STATE });
});
