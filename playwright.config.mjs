import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.RANKMADAR_PW_PORT || 4319);
const DATA = process.env.RANKMADAR_PW_DATA || path.join(process.cwd(), 'artifacts', 'pw-data');

// The PostgreSQL gate is a separate project with its own server, port and data directory.
// Without RANKMADAR_PG_URL it is not registered at all, so `npx playwright test` keeps running
// exactly the JSON-backed suite; with it, the suite runs against that real database and the
// seed script fails loudly instead of falling back to JSON or SQLite.
//
// Asking for that file (or that project) by name without the URL still registers the project,
// so the run fails with the spec's own "RANKMADAR_PG_URL is required" error instead of a generic
// "no tests found" that could be mistaken for a pass.
const PG_URL = String(process.env.RANKMADAR_PG_URL || '').trim();
const PG_PORT = Number(process.env.RANKMADAR_PW_PG_PORT || 4320);
const PG_DATA = process.env.RANKMADAR_PW_PG_DATA || path.join(process.cwd(), 'artifacts', 'pw-pg-data');
const ASKED_FOR_PG = process.argv.slice(2).some((a) => /pg-persistence|(^|=)postgres$/i.test(a));

const projects = [
  { name: 'setup', testMatch: /auth\.setup\.mjs/ },
  {
    name: 'chromium',
    testMatch: /m7-distribution\.spec\.mjs/,
    dependencies: ['setup'],
    use: { ...devices['Desktop Chrome'], storageState: 'artifacts/pw-auth.json' },
  },
];
if (PG_URL || ASKED_FOR_PG) {
  projects.push({
    name: 'postgres',
    testMatch: /pg-persistence\.spec\.mjs/,
    // No storageState: this suite signs in through the real form on every run.
    use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${PG_PORT}` },
  });
}

export default defineConfig({
  testDir: './tests/browser',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'artifacts/playwright-report', open: 'never' }]],
  outputDir: 'artifacts/playwright',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects,
  webServer: [
    {
      command: 'node scripts/seed-pw.mjs && node server/m2.mjs',
      url: `http://127.0.0.1:${PORT}/editor`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
      // The seed script and the server must agree on the directory, so both read this value.
      env: { RANKMADAR_DATA: DATA, RANKMADAR_PW_DATA: DATA, RANKMADAR_PORT: String(PORT), NODE_ENV: 'test' },
    },
    ...(PG_URL ? [{
      // The seed opens its own server on the same database, restarts it to prove the record
      // survived, then this server serves it to the browser.
      command: 'node scripts/seed-pw-postgres.mjs && node server/m2.mjs',
      url: `http://127.0.0.1:${PG_PORT}/editor`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        RANKMADAR_DATA: PG_DATA,
        RANKMADAR_PW_PG_DATA: PG_DATA,
        RANKMADAR_PG_URL: PG_URL,
        RANKMADAR_STORAGE: PG_URL,
        RANKMADAR_IDENTITY: 'postgres',
        RANKMADAR_PORT: String(PG_PORT),
        NODE_ENV: 'test',
      },
    }] : []),
  ],
});
