/**
 * "The HTML file on disk actually changed."
 *
 * Two surfaces write to disk, and the suite checks both:
 *
 *   • the dashboard/editor save writes the product's page store (asserted in 03-editor.spec.ts:
 *     the `youst-seo.json` record on disk holds the saved title);
 *   • the single-site plugin server is the surface that rewrites the page's HTML file. It requires
 *     the product's own per-run write token (issued at startup and injected into its admin bundle);
 *     this spec obtains that token from the product, saves through it, and compares the bytes.
 *
 * The plugin server runs against its own disposable copy of the demo site (E:/tmp/uif3-site-w), so
 * the demo itself is never modified.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { shot, state } from './lib/env'

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

test.describe('the product rewrites the HTML file on disk', () => {
  test('saving through the plugin server changes the file and keeps a .bak of the original', async ({ page, request }, testInfo) => {
    const plugin = state().pluginURL
    const file = path.join(state().sites.write.root, 'products', 'index.html')
    expect(fs.existsSync(file), 'the disposable site copy must exist: ' + file).toBe(true)

    const before = sha256(file)
    const original = fs.readFileSync(file, 'utf8')
    expect(original).not.toContain('Acceptance rewrite')

    // the write token is the product's own: it is injected into the admin bundle it serves
    const adminJs = await request.get(plugin + '/__youst/admin.js')
    expect(adminJs.status()).toBe(200)
    const token = /var TOKEN = '([^']+)'/.exec(await adminJs.text())?.[1]
    expect(token, 'the plugin server issues a per-run write token').toBeTruthy()

    const newTitle = 'Acceptance rewrite | Nile Plastics injection molding'
    const res = await request.post(plugin + '/__youst/api/save', {
      headers: { 'x-youst-token': token! },
      data: { path: '/products/', fields: { title: newTitle } },
    })
    expect(res.status()).toBe(200)
    const body = (await res.json()) as { written: boolean; changes: string[]; backup?: string }
    expect(body.written).toBe(true)
    // the product reports the field it touched (`~title` = updated in place, `+title` = added)
    expect(body.changes.some((c) => /title/.test(c)), 'the save must report the title it wrote').toBe(true)

    // the bytes on disk changed, and the change is the title, not a reformat
    const after = sha256(file)
    expect(after).not.toBe(before)
    const written = fs.readFileSync(file, 'utf8')
    expect(written).toContain(newTitle)
    expect(body.backup).toBe('index.html.bak')

    // a one-time backup holds the pre-save bytes
    const backupFile = file + '.bak'
    expect(fs.existsSync(backupFile)).toBe(true)
    expect(fs.readFileSync(backupFile, 'utf8')).toBe(original)

    // and the served page carries the new title
    const served = await request.get(plugin + '/products/')
    expect(await served.text()).toContain(newTitle)

    // evidence: the plugin admin screen the owner uses for this save
    await page.goto(plugin + '/__youst/admin')
    await shot(page, '21-plugin-admin-html-writer', testInfo, { fullPage: false })

    testInfo.annotations.push({
      type: 'html-write',
      description: `${path.basename(file)} sha256 ${before.slice(0, 12)} → ${after.slice(0, 12)}, backup index.html.bak`,
    })
  })
})
