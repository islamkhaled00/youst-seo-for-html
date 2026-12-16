import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

/**
 * UI-F3 acceptance suite.
 *
 * It never touches the owner's demo: `globalSetup` provisions a disposable organization, three
 * disposable website copies and a disposable data dir (E:/tmp/uif3-*), starts the product's own
 * server from this worktree on port 4491 against that data dir, and writes the authenticated
 * cookie states the specs reuse. `globalTeardown` stops both servers.
 *
 *   npm run test:acceptance        (from dashboard/)
 */
const HERE = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.UIF3_PORT || 4491)
export const EVIDENCE_DIR = path.resolve(HERE, '..', 'docs', 'ui-evidence', 'acceptance')

// Playwright imports this file twice (worker + runner); keep the directory creation idempotent.
fs.mkdirSync(EVIDENCE_DIR, { recursive: true })

export default defineConfig({
  testDir: './tests/acceptance',
  testMatch: /.*\.spec\.ts$/,
  // The suite mutates one disposable product instance on purpose (save → reload → restore), so a
  // single worker keeps every assertion against a state the previous test actually produced.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: './tests/acceptance/.artifacts',
  globalSetup: './tests/acceptance/global-setup.ts',
  globalTeardown: './tests/acceptance/global-teardown.ts',
  use: {
    // The origin only: the dashboard lives under /admin/app (vite `base`), and `app()` in
    // tests/acceptance/lib/env.ts is the single place that mount point is written down.
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
})
