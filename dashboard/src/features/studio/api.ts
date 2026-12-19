/**
 * The studio's HTTP adapter — thin on purpose.
 *
 * Every call goes through the dashboard's own `@/lib/api` client (session cookie + CSRF header),
 * so there is no second transport and no second auth path. The shapes below are what the product's
 * routes return: `POST …/pages/:pid/analysis` (server/api-v1.mjs), `PUT …/pages/:pid` for metadata,
 * and the body-write route of docs/STUDIO-CONTRACTS.md §1 once a build serves it.
 */
import { get, post, put, toApiFailure, type ApiFailure } from '@/lib/api'

export type AnalysisCheck = {
  id: string
  rating?: string | null
  score: number | null
  hasScore: boolean
  /** The engine's own sentence (the `detail` column of the Rust content assessment). */
  text: string
  source: string
  state?: string | null
}

export type AnalysisScores = {
  seo: { score: number | null; rating: string; state?: string; source: string }
  readability: { score: number | null; rating: string; state?: string; source: string }
}

export type AnalysisResponse = {
  page: { id: string; url: string | null; websiteId: string }
  language: string
  languageSupported: boolean
  languageSource: string
  analysisLanguage: string
  direction: 'rtl' | 'ltr'
  message?: string
  distribution: unknown
  input: { keyphrase: string; title: string; description: string; slug: string }
  scores: AnalysisScores
  scoring: unknown
  checks: { seo: AnalysisCheck[]; readability: AnalysisCheck[]; arabic?: { id: string; status: string | null; text: string }[] }
  recommendations: { id: string; rating?: string; hint: string }[]
  measurements: {
    words: number
    characters: number
    titleWidth: number | null
    titleWidthEstimate: boolean
    titleWidthMethod?: string
  }
  notes?: string[]
}

export type AnalysisInput = {
  content: string
  title: string
  description: string
  keyphrase: string
  lang: 'ar' | 'en'
  headings: string[]
  alts: string[]
  anchors: string[]
  anchorHosts: string[]
}

export function runAnalysis(siteId: string, pageId: string, input: AnalysisInput) {
  return post<AnalysisResponse>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId) + '/analysis',
    input
  )
}

export type MetadataFields = { title?: string; description?: string; keyphrase?: string }

/** The existing metadata route; `If-Match` is the version etag the API itself sets on read. */
export function saveMetadata(siteId: string, pageId: string, fields: MetadataFields, version: number | null) {
  return put<{ record: { version: number }; revision?: string }>(
    '/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId),
    fields,
    version === null ? undefined : { headers: { 'if-match': '"v' + version + '"' } }
  )
}

/** The write target of STUDIO-CONTRACTS.md §1: one region, never the document. */
export type PublishTarget = { kind: 'static-html'; file: string; region: string }

export type PublishRequest = {
  html: string
  title: string
  ifMatch: string
  target: PublishTarget
  publish: true
}

/**
 * The route's own response, kept verbatim. Optional on every field because the UI must render what
 * arrived, not what a successful implementation would have sent.
 */
export type PublishResponse = {
  written?: boolean
  revision?: string
  backup?: string
  region?: string
  bytesBefore?: number
  bytesAfter?: number
  unchangedOutsideRegion?: boolean
  error?: { code?: string; message?: string }
}

/**
 * The body as the file on disk holds it, plus the revision string that the contract's `ifMatch`
 * compares against. Two things forced this call to exist:
 *
 *  - `ifMatch` is the FILE's revision (`sha256:<hex>`), not the page record's `"v7"` — sending the
 *    record tag is rejected with 409, which is exactly what happened in the first end-to-end run;
 *  - the record's `content` is extracted text, so seeding the editor from it would flatten the body
 *    on the first publish.
 */
export type ContentSnapshot = {
  html?: string
  revision?: string
  region?: string
  file?: string
  title?: string
  error?: { code?: string; message?: string }
}

export function readContent(pageId: string, target?: { file?: string | null; region?: string | null }) {
  const query = new URLSearchParams()
  const file = String(target?.file || '').trim()
  const region = String(target?.region || '').trim()
  // The route requires the file: without it the server answers 422 EVALID and the studio would
  // seed the editor from the record's extracted text and lose the file's revision. The target is
  // the same one the publish call sends, so preview, editor seeding and publishing agree.
  if (file) query.set('file', file)
  if (region) query.set('region', region)
  const suffix = query.toString() ? '?' + query.toString() : ''
  return get<ContentSnapshot>('/v1/pages/' + encodeURIComponent(pageId) + '/content' + suffix)
}

export function publishContent(pageId: string, body: PublishRequest) {
  return post<PublishResponse>('/v1/pages/' + encodeURIComponent(pageId) + '/content', body)
}

export type PublishCapability =
  | { state: 'available' }
  | { state: 'unavailable'; reason: string }
  | { state: 'unknown'; reason: string }

/**
 * Is this build serving the body-write route?
 *
 * The probe posts an *empty* object: an implementation that follows the contract rejects a request
 * without `html` before any write (rule 2, "validate before writing"), so the probe cannot publish
 * anything. A 404 whose code is `NOT_FOUND` is the router saying the path does not exist — the
 * baseline's own answer, verified against the running product. Anything else means the route is
 * mounted (validation, auth, CSRF, conflict or non-writable integration) and is treated as present.
 */
export async function probePublish(pageId: string): Promise<PublishCapability> {
  try {
    await post('/v1/pages/' + encodeURIComponent(pageId) + '/content', {})
    // A success to an empty body would mean the endpoint wrote something — which the contract
    // forbids. Report it as present; the publish call itself still shows only what the server says.
    return { state: 'available' }
  } catch (error) {
    const failure: ApiFailure = toApiFailure(error)
    if (failure.network) return { state: 'unknown', reason: failure.code }
    if (failure.status === 404 && (failure.code === 'NOT_FOUND' || failure.code === 'ENOTFOUND')) {
      return { state: 'unavailable', reason: failure.code }
    }
    if (failure.status === 404) return { state: 'unavailable', reason: failure.code }
    return { state: 'available' }
  }
}

export type PageRecordShape = {
  id: string
  url: string | null
  title: string | null
  description: string | null
  slug: string | null
  version: number
  content?: string | null
  keyphrase?: string | null
  keyphrases?: unknown
  /** Present only on builds that model a write target on the page. */
  target?: { kind?: string; file?: string; region?: string } | null
  file?: string | null
  region?: string | null
  modifiedAt: string | null
}

export type PageDetailShape = {
  record: PageRecordShape
  resolved?: Record<string, unknown>
}

export function fetchPageDetail(siteId: string, pageId: string) {
  return get<PageDetailShape>('/v1/websites/' + encodeURIComponent(siteId) + '/pages/' + encodeURIComponent(pageId))
}

/**
 * The region target sent with a publish.
 *
 * Taken from the page record when the build models one. Otherwise derived from the page's own URL —
 * and shown in the publish dialog exactly as it will be sent, because the server, not this UI,
 * decides whether that region is writable (it refuses with 422 `ENoRegionWritable` when it is not).
 */
export function publishTarget(record: PageRecordShape): { target: PublishTarget; derived: boolean } {
  const fromRecord = record.target && typeof record.target === 'object' ? record.target : null
  if (fromRecord && fromRecord.file) {
    return {
      target: {
        kind: 'static-html',
        file: String(fromRecord.file),
        region: String(fromRecord.region || record.region || 'main'),
      },
      derived: false,
    }
  }
  if (record.file) {
    return { target: { kind: 'static-html', file: String(record.file), region: String(record.region || 'main') }, derived: false }
  }
  return { target: { kind: 'static-html', file: fileOfUrl(record.url), region: String(record.region || 'main') }, derived: true }
}

/** `https://site/about/` → `about/index.html`; `/products` → `products/index.html`. */
export function fileOfUrl(url: string | null): string {
  const path = (() => {
    const value = String(url || '')
    if (!value) return '/'
    try {
      return new URL(value).pathname
    } catch {
      return value.startsWith('/') ? value : '/' + value
    }
  })()
  const clean = path.replace(/^\/+/, '')
  if (!clean) return 'index.html'
  if (/\.[a-z0-9]{2,5}$/i.test(clean)) return clean
  return clean.replace(/\/+$/, '') + '/index.html'
}

/** `"v7"` — the etag form the product API writes and reads. */
export function versionTag(version: number | null): string {
  return version === null ? '' : '"v' + version + '"'
}
