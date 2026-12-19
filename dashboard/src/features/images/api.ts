/**
 * Data access for the Image SEO screen.
 *
 * Every call goes to a route that exists in this build:
 *   GET  /api/v1/images?websiteId=…                 the website-wide audit
 *   GET  /api/v1/images/file?websiteId=…&src=…&w=…  the real bytes (and thumbnails)
 *   POST /api/v1/images/scan                        write `images` onto the page records
 *   POST /api/v1/images/optimise                    preview: measured bytes, no write
 *   POST /api/v1/images/optimise/apply              write, with a backup
 *   GET  /api/v1/images/backups                     the backups this server holds
 *   POST /api/v1/images/restore                     put the original bytes back
 *
 * Nothing is computed here: every byte count, percentage and state arrives from the server.
 */
import { get, post, put, toApiFailure } from '@/lib/api'

export type AssessmentState = 'ok' | 'problem' | 'unknown' | 'not-applicable'

export type ImageAssessment = {
  id: string
  state: AssessmentState
  rank: number
  message: string
  evidence: Record<string, unknown>
}

export type ImageFile = {
  rel: string
  bytes: number
  format: string
  mime: string
  width: number | null
  height: number | null
  vector: boolean
}

export type ImageRow = {
  key: string
  src: string
  absoluteUrl: string | null
  pageId: string | null
  pageUrl: string
  pageTitle: string | null
  keyphrase: string | null
  alt: string | null
  altMissing: boolean
  altEmpty: boolean
  title: string | null
  widthAttr: string | null
  heightAttr: string | null
  role: string
  decorative: boolean
  kind: 'decorative' | 'informative' | 'undetermined'
  lazy: boolean
  file: ImageFile | null
  references: { pageId: string | null; url: string }[]
  resolution: { kind: 'local' | 'remote' | 'data' | 'invalid'; rel: string | null; host: string | null; reason: string | null }
  assessments: ImageAssessment[]
  counts: Record<AssessmentState, number>
  severity: AssessmentState
  severityRank: number
  problems: string[]
  unknowns: string[]
}

export type SharpCapability = {
  sharp: { installed: boolean; version: string | null; vips: string | null }
  formats: string[]
  canOptimise: boolean
  reason: string | null
  recommendations: string[]
}

export type ImagesTotals = {
  pages: number
  pagesWithImages: number
  pagesWithoutImages: number
  images: number
  occurrences: number
  uniqueFiles: number
  imagesWithFile: number
  imagesWithoutFile: number
  decorative: number
  missingAlt: number
  emptyAlt: number
  emptyAltInformative: number
  emptyAltDecorative: number
  remote: number
  bytes: number
  uniqueBytes: number
  averageBytes: number
  imagesWithProblems: number
  imagesUnknown: number
  imagesOk: number
  imagesNotApplicable: number
  oversize: number
  duplicateAlt: number
  genericAlt: number
  stuffedAlt: number
  badFilename: number
  badDimensions: number
  brokenReference: number
  heaviest: { src: string; pageUrl: string; bytes: number; format: string } | null
  filtered: number
  shown: number
}

export type ImagesAudit = {
  websiteId: string
  baseUrl: string | null
  root: { known: boolean; name: string | null; configured: string | null }
  capability: SharpCapability
  totals: ImagesTotals
  byAssessment: Record<string, Record<AssessmentState, number>>
  assessmentIds: string[]
  pages: { pageId: string | null; url: string; title: string | null; source: string; reason: string | null; images: number }[]
  sources: { record: number; html: number; none: number }
  sourceDocs: Record<string, string>
  limitations: string[]
  sortedBy: string
  filters: Record<string, unknown>
  rows: ImageRow[]
  offset: number
  limit: number
  hasMore: boolean
  generatedAt: string
}

export type OptimisePlan = {
  src: string
  target: string
  samePath: boolean
  targetExists: boolean
  format: { from: string; to: string }
  quality: number
  width: { from: number | null; to: number | null }
  height: { from: number | null; to: number | null }
  beforeBytes: number
  afterBytes: number
  savedBytes: number
  savedPercent: number | null
  smaller: boolean
  gain: boolean
  sha256: { before: string; after: string }
  htmlUpdateRequired: boolean
  references: { otherPages: { pageUrl: string }[] }
  outputNameOk: boolean
  limits: { maxBytes: number; maxPixels: number }
}

export type Refusal = { code: string; message: string; detail: unknown }

export type PreviewResponse = {
  state: 'ok'
  websiteId: string
  plan: OptimisePlan
  references: { pages: { pageUrl: string }[]; otherPages: { pageUrl: string }[] }
  capability: SharpCapability
  write: string
}

export type PreviewFailure = {
  state: 'refused' | 'unavailable'
  refused: Refusal
  capability?: SharpCapability
}

export type ApplyResponse = {
  websiteId: string
  state: 'ok'
  applied: {
    src: string
    target: string
    samePath: boolean
    format: { from: string; to: string }
    quality: number
    width: { from: number | null; to: number | null }
    beforeBytes: number
    afterBytes: number
    savedBytes: number
    savedPercent: number | null
    backupId: string
    htmlUpdateRequired: boolean
    note: string
  }
}

export type BackupRow = {
  id: string
  createdAt: string
  src: string
  target: string
  beforeBytes: number
  afterBytes: number
  format: { from: string; to: string }
  restoredAt: string | null
}

export type ScanResponse = {
  state: 'ok' | 'no_root'
  websiteId: string
  pages: number
  updated: number
  unchanged: number
  unreadable?: number
  root?: string | null
  cannot?: string[]
  limitation?: string
  generatedAt: string
}

export type AuditParams = {
  /** server-side page filter: the page URL exactly as the row reports it */
  page?: string
  severity?: string
  check?: string
  state?: string
  format?: string
  alt?: string
  q?: string
  sort?: string
  limit?: number
}

const site = (path: string, siteId: string) => path + (path.includes('?') ? '&' : '?') + 'websiteId=' + encodeURIComponent(siteId)

export function fetchImages(siteId: string, params: AuditParams = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === 'all') continue
    search.set(key, String(value))
  }
  const suffix = search.toString()
  return get<ImagesAudit>('/v1/images?websiteId=' + encodeURIComponent(siteId) + (suffix ? '&' + suffix : ''))
}

/** The image byte endpoint. Same-origin, session-authenticated: an `<img src>` is enough. */
export function imageUrl(siteId: string, src: string, width?: number) {
  const params = new URLSearchParams({ websiteId: siteId, src })
  if (width) params.set('w', String(width))
  return '/api/v1/images/file?' + params.toString()
}

export function scanImages(siteId: string) {
  return post<ScanResponse>(site('/v1/images/scan', siteId), { confirm: true })
}

export function previewOptimisation(siteId: string, body: { src: string; format: string; quality?: number; maxWidth?: number }) {
  return post<PreviewResponse>(site('/v1/images/optimise', siteId), body)
}

export function applyOptimisation(siteId: string, body: {
  src: string
  format: string
  quality?: number
  maxWidth?: number
  confirm: true
  confirmShared?: boolean
  overwrite?: boolean
}) {
  return post<ApplyResponse>(site('/v1/images/optimise/apply', siteId), body)
}

export function fetchBackups(siteId: string) {
  return get<{ websiteId: string; rows: BackupRow[] }>(site('/v1/images/backups', siteId))
}

/**
 * `sha256` is the checksum the server verified the restored bytes against (`restoreBackup` refuses
 * with `EVERIFY` when the bytes it wrote do not match the backup). The sheet hashes the bytes the
 * server now serves and compares the two, so a restore is checked from both ends.
 */
export function restoreImage(siteId: string, backupId: string) {
  return post<{
    websiteId: string
    state: 'ok'
    restored: { id: string; src: string; bytes: number; sha256: string; restoredAt: string }
  }>(
    site('/v1/images/restore', siteId),
    { backupId, confirm: true },
  )
}

/**
 * Capability of *this server* — the same public route the audit embeds, fetched on its own so the
 * toolbar can say what the optimiser can do before anything is measured.
 */
export function fetchCapability() {
  return get<{ capability: SharpCapability; generatedAt: string }>('/v1/images/capability')
}

/* ---------------------------------------------------------------- metadata ---- */

/**
 * There is no image-metadata route in this build.
 *
 * `packages/rankmadar-images` carries `alt` and `title` per image (see `src/extract.mjs`) and the
 * product documents the absence explicitly: "Editing `alt` text from this screen — **not
 * implemented** — alt is edited in the editor or the site's markup" (`docs/IMAGE-SEO.md`). No
 * endpoint accepts an alt/title/caption write, so this module **does not invent one**: it asks the
 * server whether the route exists and reports the answer it got.
 *
 * A server that grows `PUT /api/v1/images/metadata` needs no change here: the probe flips to
 * `present` and the fields become writable.
 */
export type MetadataProbe = {
  /** `absent` — this build has no such endpoint; `present` — it answered; `blocked` — refused by role/CSRF. */
  verdict: 'present' | 'absent' | 'blocked'
  status: number
  code: string
  message: string
  route: string
}

const METADATA_ROUTE = 'PUT /api/v1/images/metadata'

export async function probeImageMetadata(siteId: string): Promise<MetadataProbe> {
  const route = site('/v1/images/metadata', siteId)
  try {
    await put<unknown>(route, {})
    return { verdict: 'present', status: 200, code: 'OK', message: 'the server accepted the request', route: METADATA_ROUTE }
  } catch (error) {
    const failure = toApiFailure(error)
    // 404 = no such endpoint (the images module answers NOT_FOUND for any path it does not own).
    if (failure.status === 404) return { verdict: 'absent', status: 404, code: failure.code, message: failure.message, route: METADATA_ROUTE }
    // 405 / 400 / 422 mean the route exists and rejected *this* request.
    if (failure.status === 405 || failure.status === 400 || failure.status === 422) {
      return { verdict: 'present', status: failure.status, code: failure.code, message: failure.message, route: METADATA_ROUTE }
    }
    return { verdict: 'blocked', status: failure.status, code: failure.code, message: failure.message, route: METADATA_ROUTE }
  }
}

/**
 * The write this screen sends when — and only when — the probe answered `present`.
 *
 * The shape is stated here in full because it is the contract a server has to implement, and the
 * sheet shows the same JSON in its unavailability note, so the request is never a mystery:
 *
 *   PUT /api/v1/images/metadata?websiteId=<wid>
 *   { "src": "/assets/gallery/plant-line.png",   // the file's path under the website root
 *     "pageId": "<pid>",                        // the occurrence being edited (an image can be used
 *                                               //   on several pages with different alt text)
 *     "alt": "…", "title": "…", "caption": "…",
 *     "confirm": true }                         // the product's own write confirmation
 *
 *   200 → { "src": "…", "pageId": "<pid>", "written": true,
 *           "previous": { "alt": "…", "title": "…", "caption": "…" } }
 *   4xx → { "error": { "code": "…", "message": "…", "requestId": "…" } }
 *
 * The write is against the page's stored `images` entry, so a later `POST /api/v1/images/scan`
 * (which re-derives the list from the HTML) would overwrite it — which is why the note says alt
 * also has to be in the markup for it to survive a rebuild. `pageId` may be null for an image the
 * audit found in HTML that no page record declares; a server that cannot place it must refuse with
 * 422 rather than guess.
 */
export type MetadataWrite = {
  src: string
  pageId: string | null
  alt: string
  title: string
  caption: string
}

export function writeImageMetadata(siteId: string, body: MetadataWrite) {
  return put<{ src: string; pageId: string | null; written: boolean; previous?: Record<string, string | null> }>(
    site('/v1/images/metadata', siteId),
    { ...body, confirm: true }
  )
}

/** The body this screen would send, printed verbatim in the unavailability note. */
export function metadataPayload(siteId: string, row: { src: string; pageId: string | null }, fields: { alt: string; title: string; caption: string }) {
  return { websiteId: siteId, ...fields, src: row.src, pageId: row.pageId, confirm: true }
}
