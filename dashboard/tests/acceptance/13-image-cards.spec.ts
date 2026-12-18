/**
 * STUDIO-6 · item 4 — the image studio cards must show the file's own pixels.
 *
 * The owner saw cards named `plant-line.png` and `packaging.png` showing the RankMadar logo. The
 * cause was in the files, not in the grid: `E:/youst-demo/site/assets/gallery/plant-line.png` was a
 * byte-identical copy of `dashboard/public/brand/rankmadar-emblem-600.png` and `packaging.png` of
 * `rankmadar-logo-720.png` (SHA-256 compared), so the studio was faithfully rendering a photograph
 * of the product logo. The fixture now draws its own pictures (tests/acceptance/lib/fixture-images.mjs)
 * and this file proves the rendering end of it:
 *
 *   1. every card whose file exists serves 200 + an image, at the file's own aspect ratio;
 *   2. the pixels on the card match the pixels of that file (mean colour, decoded in the browser),
 *      and do not match the product artwork;
 *   3. a file the site declares but the disk does not have renders a labelled placeholder — never a
 *      stand-in picture, never the brand mark.
 */
import { expect, test, type Page } from '@playwright/test'
import { app, setCookie, shot, state } from './lib/env'

test.use({ storageState: state().states.owner })

const A = state().sites.a

type AuditRow = {
  key: string
  src: string
  pageUrl: string
  alt: string | null
  file: { format: string; bytes: number; width: number | null; height: number | null; rel: string } | null
  references: unknown[]
}

async function audit(page: Page) {
  const res = await page.context().request.get('/api/v1/images?websiteId=' + A.id)
  expect(res.status(), 'GET /api/v1/images must answer').toBe(200)
  return (await res.json()) as { rows: AuditRow[]; totals: { images: number } }
}

/** Mean colour of an image URL, decoded by the browser that will paint it. */
type Mean = { w: number; h: number; rgb: [number, number, number]; ok: boolean; status: number; type: string | null }

async function meanColour(page: Page, url: string): Promise<Mean> {
  return page.evaluate(async (target: string) => {
    const res = await fetch(target, { credentials: 'include' })
    const type = res.headers.get('content-type')
    if (!res.ok) return { w: 0, h: 0, rgb: [0, 0, 0] as [number, number, number], ok: false, status: res.status, type }
    const buf = await res.arrayBuffer()
    const bmp = await createImageBitmap(new Blob([buf], { type: type || 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 32
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bmp, 0, 0, 32, 32)
    const data = ctx.getImageData(0, 0, 32, 32).data
    let r = 0
    let g = 0
    let b = 0
    for (let i = 0; i < data.length; i += 4) {
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
    }
    const n = data.length / 4
    return {
      w: bmp.width,
      h: bmp.height,
      rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)] as [number, number, number],
      ok: true,
      status: res.status,
      type,
    }
  }, url)
}

const distance = (a: [number, number, number], b: [number, number, number]) =>
  Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))

test.describe('image studio · the card picture is the file’s picture', () => {
  test('every card serves its own file and its own pixels, and the brand mark is nowhere', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/images'))
    await expect(page.getByTestId('images-studio')).toBeVisible()
    const grid = page.getByTestId('images-grid-scroll')
    await expect(grid).toBeVisible()
    // the windowed grid keeps a few dozen nodes; the fixture has five images, so all are mounted
    await expect(grid).toHaveAttribute('data-rows', String((await audit(page)).rows.length))

    const rows = (await audit(page)).rows
    const withFile = rows.filter((row) => row.file)
    const withoutFile = rows.filter((row) => !row.file)
    expect(withFile.length, 'the fixture must declare real pictures').toBeGreaterThanOrEqual(3)
    expect(withoutFile.length, 'and at least one file the disk does not have').toBeGreaterThanOrEqual(1)

    // the product artwork, as the browser decodes it: every card must be far from this colour
    const brand = await meanColour(page, app('/brand/rankmadar-logo-720.png'))
    expect(brand.ok, 'the approved lockup must be fetchable as the reference').toBe(true)

    const seen: Record<string, { thumb: Mean; original: Mean }> = {}

    for (const row of withFile) {
      const card = page.locator('[data-testid="image-card"][data-key="' + row.key + '"]')
      await expect(card, 'a card for ' + row.src + ' must be on screen').toHaveCount(1)

      const img = card.getByTestId('image-thumb')
      await expect(img, row.src + ' must render an <img>').toHaveCount(1)
      const src = await img.getAttribute('src')
      expect(src, row.src + ' must go through the product image route').toContain('/api/v1/images/file?')
      expect(src, row.src + ' must be served by the image route and not a branded asset').not.toContain('/brand/')

      // 1. the bytes on the wire are an image, and they are the file's shape
      const thumb = await meanColour(page, src!)
      expect(thumb.status, src + ' must answer 200').toBe(200)
      expect(thumb.type, src + ' must answer with an image').toMatch(/^image\//)
      expect(thumb.ok, src + ' must decode in the browser').toBe(true)
      if (row.file!.width && row.file!.height) {
        const wanted = Math.min(320, row.file!.width)
        expect(thumb.w, src + ' is a thumbnail of the file width').toBe(wanted)
        const ratio = thumb.w / thumb.h
        const fileRatio = row.file!.width / row.file!.height
        expect(Math.abs(ratio - fileRatio) / fileRatio, row.src + ' keeps the file aspect ratio').toBeLessThan(0.03)
      }

      // 2. those pixels are the file's own pixels (the original, through the same route)
      const original = await meanColour(
        page,
        '/api/v1/images/file?websiteId=' + A.id + '&src=' + encodeURIComponent(row.src),
      )
      expect(original.ok, 'the original of ' + row.src + ' must be readable').toBe(true)
      const delta = distance(thumb.rgb, original.rgb)
      expect(delta, row.src + ' thumbnail vs original mean colour ' + JSON.stringify([thumb.rgb, original.rgb])).toBeLessThanOrEqual(18)

      // 3. and they are not the product artwork
      const brandDelta = distance(thumb.rgb, brand.rgb)
      expect(
        brandDelta,
        row.src + ' must not render the brand artwork: card ' + JSON.stringify(thumb.rgb) + ' vs brand ' + JSON.stringify(brand.rgb),
      ).toBeGreaterThan(30)

      seen[row.src] = { thumb, original }
    }

    // distinct files must look distinct: two cards with the same picture is the defect returning
    const colours = Object.values(seen).map((entry) => entry.thumb.rgb)
    for (let i = 0; i < colours.length; i += 1) {
      for (let j = i + 1; j < colours.length; j += 1) {
        expect(distance(colours[i], colours[j]), 'two different files must not share one picture').toBeGreaterThan(20)
      }
    }

    // 4. the missing file: a labelled placeholder, no <img>, no brand artwork
    for (const row of withoutFile) {
      const card = page.locator('[data-testid="image-card"][data-key="' + row.key + '"]')
      await expect(card).toHaveCount(1)
      const placeholder = card.getByTestId('image-thumb-missing')
      await expect(placeholder, row.src + ' must show a labelled placeholder').toBeVisible()
      await expect(placeholder).toContainText(/file not found|تعذّرت|غير موجود/i)
      await expect(card.getByTestId('image-thumb'), row.src + ' must not paint a picture').toHaveCount(0)
      await expect(card.locator('img[src*="/brand/"]')).toHaveCount(0)
    }

    // nothing on this screen may source the product's own artwork
    await expect(page.locator('[data-testid="images-grid"] img[src*="/brand/"]')).toHaveCount(0)

    await shot(page, 'studio6-image-cards', testInfo, { fullPage: true })
  })

  test('a thumbnail that fails to load falls back to a labelled placeholder, not an empty box', async ({ page }, testInfo) => {
    await setCookie(page, 'lang', 'en')
    await page.goto(app('/images'))
    await expect(page.getByTestId('images-studio')).toBeVisible()

    const rows = (await audit(page)).rows.filter((row) => row.file)
    expect(rows.length).toBeGreaterThan(0)

    // take the bytes away *after* the audit, the way a deleted or renamed file behaves
    const victim = rows[0]
    const matchesThumb = (url: URL) => url.href.includes('/api/v1/images/file?') && url.href.includes(encodeURIComponent(victim.src))
    await page.route(matchesThumb, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'gone' }))

    await page.reload()
    await expect(page.getByTestId('images-studio')).toBeVisible()
    const card = page.locator('[data-testid="image-card"][data-key="' + victim.key + '"]')
    await expect(card).toHaveCount(1)
    await expect(card.getByTestId('image-thumb-missing')).toBeVisible()
    await expect(card.getByTestId('image-thumb-missing')).toContainText(/could not be read|تعذّرت/i)
    await expect(card.locator('img[src*="/brand/"]')).toHaveCount(0)

    await page.unroute(matchesThumb)
    await shot(page, 'studio6-image-card-unreadable', testInfo)
  })
})
