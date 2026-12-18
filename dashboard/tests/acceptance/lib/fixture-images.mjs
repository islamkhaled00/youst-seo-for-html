/**
 * The gallery pictures the image-studio fixtures point at.
 *
 * Why this file exists: the demo site's `/assets/gallery/*.png` were, until STUDIO-6,
 * byte-identical copies of the *product* artwork (`rankmadar-emblem-600.png` and
 * `rankmadar-logo-720.png`, SHA-256 compared). The image studio was therefore telling the truth
 * and the owner still saw "the RankMadar logo" on cards named `plant-line.png` and
 * `packaging.png`: the files themselves were the logo. Nothing in the dashboard could have fixed
 * that, and no dashboard change should paper over it.
 *
 * So the fixture owns its pixels. These are drawn here — deterministic, no dependency, no binary
 * blob in the repository — with a dominant colour that is not the brand's, so a spec can prove a
 * card renders the file's own pixels rather than a stand-in.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/* --------------------------------------------------------------------- png ---- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

/** Encode an RGB PNG from a `(x, y) => [r, g, b]` painter. 8-bit, no alpha, no interlacing. */
export function encodePng(width, height, paint) {
  const raw = Buffer.alloc(height * (1 + width * 3))
  let p = 0
  for (let y = 0; y < height; y += 1) {
    raw[p] = 0 // filter: none
    p += 1
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y)
      raw[p] = r & 0xff
      raw[p + 1] = g & 0xff
      raw[p + 2] = b & 0xff
      p += 3
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: truecolour
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* ------------------------------------------------------------------ scenes ---- */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const mix = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t))

/** An injection-moulding line: steel floor, a conveyor, a row of cyan bottles, a red rail. */
function plantLine(x, y) {
  if (y < 150) return mix([16, 24, 39], [38, 52, 74], y / 150) // wall
  if (y < 190) return [24, 30, 40] // top rail
  if (y < 200) return [196, 62, 48] // safety rail
  if (y < 430) {
    // conveyor belt with evenly spaced containers
    const belt = y > 380 && y < 420 ? [70, 82, 96] : [52, 62, 74]
    const column = Math.floor((x - 30) / 90)
    const inColumn = x - 30 - column * 90
    const bottleTop = 210
    if (column >= 0 && column < 6 && inColumn > 18 && inColumn < 70 && y > bottleTop && y < 380 && (y - bottleTop) % 170 >= 0) {
      const t = (y - bottleTop) / 170
      const body = mix([0, 201, 183], [10, 120, 140], clamp(t, 0, 1))
      if (inColumn > 26 && inColumn < 62) return body
    }
    return belt
  }
  return mix([44, 52, 64], [26, 32, 42], (y - 430) / 170) // floor
}

/** Stacked, taped cartons on a kraft pallet. */
function packaging(x, y) {
  const tape = (v) => v % 120 < 8
  if (y < 300) {
    const row = y < 150 ? 0 : 1
    const boxTop = row === 0 ? 20 : 150
    const inBox = y - boxTop
    const edge = (x % 180 < 6) || (y % 150 < 6)
    if (edge) return [120, 84, 48]
    if (tape(x)) return [214, 198, 168]
    if (inBox >= 0 && inBox < 150) return mix([176, 128, 74], [154, 108, 62], (inBox % 150) / 150)
    return [176, 128, 74]
  }
  if (y < 360) return [150, 106, 60] // pallet
  if (y < 372) return [112, 78, 44]
  return [58, 44, 30] // floor
}

/** A certification badge: blue ring, white field, a dark tick. */
function certified(x, y) {
  const cx = 96
  const cy = 96
  const d = Math.hypot(x - cx, y - cy)
  if (d > 92) return [244, 246, 250]
  if (d > 78) return [20, 78, 120]
  if (d > 70) return [244, 246, 250]
  // the tick: two thick strokes
  const inStroke = (ax, ay, bx, by) => {
    const dx = bx - ax
    const dy = by - ay
    const t = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)
    if (t < 0 || t > 1) return false
    const px = ax + t * dx
    const py = ay + t * dy
    return Math.hypot(x - px, y - py) < 8
  }
  if (inStroke(62, 100, 86, 124) || inStroke(86, 124, 134, 68)) return [8, 92, 78]
  return [244, 246, 250]
}

export const GALLERY = [
  { name: 'plant-line.png', width: 600, height: 600, paint: plantLine, subject: 'injection moulding line' },
  { name: 'packaging.png', width: 720, height: 405, paint: packaging, subject: 'stacked cartons' },
  { name: 'certified.png', width: 192, height: 192, paint: certified, subject: 'certification badge' },
]

/**
 * Write the three pictures into `dir` (created if needed) and return what was written.
 * `backup` keeps any file it replaces next to it as `<name>.studiobak`, so nothing is lost.
 */
export function writeGalleryImages(dir, { backup = true } = {}) {
  fs.mkdirSync(dir, { recursive: true })
  const written = []
  for (const image of GALLERY) {
    const target = path.join(dir, image.name)
    if (backup && fs.existsSync(target)) {
      const old = fs.readFileSync(target)
      const bak = target + '.studiobak'
      if (!fs.existsSync(bak)) fs.writeFileSync(bak, old)
    }
    const bytes = encodePng(image.width, image.height, image.paint)
    fs.writeFileSync(target, bytes)
    written.push({ ...image, file: target, bytes: bytes.length, paint: undefined })
  }
  return written
}
