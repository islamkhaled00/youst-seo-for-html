/** Shapes returned by the product's real APIs. Nothing here is invented. */

export type User = {
  id: string
  email: string
  name?: string
}

export type Website = {
  id: string
  orgId: string
  name: string
  baseUrl?: string
  root?: string
  createdAt?: string
}

export type Session = {
  user: User
  permissions: string[]
  websites: Website[]
  csrf: string | null
}

export type SiteStatus = 'ok' | 'partial' | 'stale' | 'empty'

export type SiteCounts = {
  total: number
  analysed: number
  unanalysed: number
  stale: number
  truncated: boolean
}

export type SiteScores = {
  seo: number | null
  readability: number | null
  seoPages: number
  readabilityPages: number
}

export type IssueCounts = { bad: number; ok: number; good: number; total: number }

/** One row of `GET /api/admin/sites` (summariseSite). */
export type SiteSummary = {
  id: string
  orgId: string
  name: string
  baseUrl: string
  root: string
  createdAt: string | null
  status: SiteStatus
  pages: SiteCounts
  scores: SiteScores
  issues: IssueCounts
  states: Record<string, number>
  lastAnalysedAt: string | null
  modifiedAt: string | null
  capabilities: { read: boolean; analyse: boolean; selectable: boolean }
}

export type SitesInventory = {
  rows: SiteSummary[]
  total: number
  limit: number
  offset: number
  hasMore: boolean
  counts: { sites: number; filtered: number; byStatus: Record<string, number> }
  limits: { defaultLimit: number; maxLimit: number }
  generatedAt: string
}

export type PageSummary = {
  id: string
  url: string | null
  title: string | null
  description: string | null
  version: number
  stale: boolean
  websiteId: string
}

export type PagesResponse = {
  rows: PageSummary[]
  total: number
  websiteId: string
}

export type AssessmentHealthRow = {
  id: string
  category: 'seo' | 'readability'
  pages: number
  bad: number
  ok: number
  good: number
  total: number
}

/** `recentRevisions()` returns a window summary, not a row list. */
export type RevisionSummary = {
  recent: number
  total: number
  windowDays: number
  windowApplied: boolean
  perPage: Record<string, number>
  scannedPages?: number
  truncated?: boolean
}

export type RevisionRow = {
  id?: string
  pageId?: string
  url?: string | null
  at?: string | null
  actor?: string | null
  fromVersion?: number | null
  toVersion?: number | null
  action?: string | null
  /** Present when this revision wrote the page file (a body publication or a restore):
   *  `file` is the website-relative path whose backup this revision recorded. */
  publish?: { file?: string | null; backup?: string | null; region?: string | null; [key: string]: unknown } | null
  [key: string]: unknown
}

export type SiteDetail = {
  site: { id: string; orgId: string; name: string; baseUrl: string; root: string; createdAt: string | null }
  siteStatus: SiteStatus
  pages: SiteCounts
  scores: SiteScores
  issues: IssueCounts
  states: Record<string, number>
  lastAnalysedAt: string | null
  settings: { name: string; baseUrl: string; sep: string; defaults: string[]; templates: string[] }
  health: { assessments: AssessmentHealthRow[]; totals: IssueCounts }
  revisions: RevisionSummary
  pageRows: {
    id: string
    url: string | null
    title: string | null
    slug: string | null
    status: string | null
    analysed: boolean
    stale: boolean
    seo: number | null
    readability: number | null
    modifiedAt: string | null
  }[]
  pageRowCount: number
  capabilities: { read: boolean; analyse: boolean; selectable: boolean }
  bulk: { maxPages: number; maxConcurrency: number; defaultPages: number }
  generatedAt: string
}

export type PageRecord = {
  id: string
  url: string | null
  title: string | null
  description: string | null
  slug: string | null
  version: number
  websiteId: string
  /** The stored body, when the record carries one; the studio edits this draft. */
  content?: string | null
  keyphrase?: string | null
  /** A write target modelled by a build that serves the body route (docs/STUDIO-CONTRACTS.md §1). */
  target?: { kind?: string; file?: string; region?: string } | null
  file?: string | null
  region?: string | null
  modifiedAt: string | null
  analysisStale?: boolean
  analysis?: {
    at?: string
    engine?: string
    contentHash?: string
    scores?: { seo?: number; readability?: number }
    seo?: { id: string; rating?: string; state?: string }[]
    readability?: { id: string; rating?: string; state?: string }[]
  } | null
  [key: string]: unknown
}

export type PageDetail = {
  record: PageRecord
  resolved: Record<string, unknown>
}

export type SiteSettings = {
  name?: string
  baseUrl?: string
  sep?: string
  defaults?: Record<string, string>
  templates?: Record<string, string>
  [key: string]: unknown
}

export type GithubInstallation = {
  id?: string | number
  account?: string
  accountType?: string
  orgId?: string
  websiteId?: string | null
  createdAt?: string
  [key: string]: unknown
}
