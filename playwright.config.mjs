import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.YOUST_PW_PORT || 4319);
const DATA = process.env.YOUST_PW_DATA || path.join(process.cwd(), 'artifacts', 'pw-data');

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
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.mjs/ },
    {
      name: 'chromium',
      testMatch: /m7-distribution\.spec\.mjs/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: 'artifacts/pw-auth.json' },
    },
  ],
  webServer: {
    command: 'node scripts/seed-pw.mjs && node server/m2.mjs',
    url: `http://127.0.0.1:${PORT}/editor`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    // The seed script and the server must agree on the directory, so both read this value.
    env: { YOUST_DATA: DATA, YOUST_PW_DATA: DATA, YOUST_PORT: String(PORT), NODE_ENV: 'test' },
  },
});
