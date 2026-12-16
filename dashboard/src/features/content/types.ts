/**
 * The shapes `GET /api/v1/websites/:id/content-intel` and `.../links` return.
 *
 * Both routes are adapters over `packages/youst-core/src/lib/content-intel.mjs` and its report
 * layer: the fields here are the ones those modules produce, not a shape invented for the UI.
 * Anything the product cannot measure arrives as a row with an explicit `state` (`needs_site`,
 * `not_applicable`, `unsupported`) — never as a zero this UI would draw as a measurement.
 */

export type IntelState = 'confirmed' | 'heuristic' | 'needs_site' | 'not_applicable' | 'unsupported'

export type StateCounts = {
  rows: number
  confirmed: number
  heuristic: number
  needs_site: number
  not_applicable: number
  unsupported: number
}

export type IntelRow = {
  id: string
  state: IntelState | string
  /** Only set where the module measured a share; null everywhere else. */
  score: number | null
  scoreBasis: string | null
  detail: string
  recommendation: string
  limitation: string
  engine?: string
  category?: 'site' | 'content' | 'technical' | string
  count?: number
  rating?: string
}

export type DuplicateGroup = { key: string; count: number; urls: string[] }

export type ContentPair = { a: string; b: string; similarity?: number; words?: number; state?: string }

export type CannibalPair = {
  a: string
  b: string
  shared: string[]
  primary: string
  reason: string
  state: string
}

export type Coverage = {
  primaryPhrase: string | null
  covered: number
  paragraphs: number
  pct: number | null
  sections: { name: string; paragraphs: number; covered: number; pct: number }[]
}

export type TermRow = { term: string; stem: string; count: number; tfPct: number }
export type PhraseRow = { phrase: string; stem: string; count: number; words: number }
export type TopicRow = { topic: string; kind: 'phrase' | 'term'; weight: number }
export type RepeatRow = { a: number; b: number; similarity: number; state: string; detail: string }

export type PageIntel = {
  id: string
  url: string
  title: string
  contentType: string
  keyphrase: string
  /** false when the module derived the primary phrase from the text itself. */
  keyphraseSupplied: boolean
  hasContent: boolean
  state: IntelState | string
  lang: string
  inventory: {
    paragraphs: number
    sentences: number
    words: number
    characters: number
    tokens: number
    sections: number
    terms?: number
    phrases?: number
  }
  coverage: Coverage
  terms: TermRow[]
  phrases: PhraseRow[]
  topics: TopicRow[]
  repeats: { count: number; pairs: RepeatRow[] }
  rows: IntelRow[]
  counts: StateCounts
}

export type ContentIntelResponse = {
  websiteId: string
  engine: string
  source: {
    storage: string
    fields: string[]
    pages: number
    withContent: number
    truncated: boolean
    keyphrase: string
  }
  state: IntelState | string
  counts: StateCounts
  site: {
    state: IntelState | string
    pages: number
    usablePages: number
    duplicateTitles: DuplicateGroup[]
    duplicateDescriptions: DuplicateGroup[]
    duplicateContent: { urls: string[]; words: number; state: string }[]
    nearDuplicateContent: ContentPair[]
    similarContent: ContentPair[]
    cannibalization: CannibalPair[]
    orphans: string[]
    cornerstone: { url: string; inbound: number; state: string }[]
    termDocumentFrequency: { term: string; stem: string; df: number }[]
    rows: IntelRow[]
  }
  pages: PageIntel[]
  states: string[]
  limits: { content: string[]; technical: string[] }
}

export type CanonicalStatus = 'missing' | 'self' | 'in_inventory' | 'outside_inventory' | 'external' | 'invalid'

export type LinkPage = {
  id: string
  url: string
  title: string
  canonical: string | null
  canonicalStatus: CanonicalStatus
  previousUrls: number
  hreflang: {
    state: IntelState | string
    entries: number
    problems: string[]
    rows: { id: string; state: string; detail: string; recommendation: string; limitation: string }[]
  }
  /** The product's own stored verdict about this page's link inventory, verbatim. */
  stored: { state: string | null; rating: string | null; text: string; source: string | null } | null
}

export type LinksResponse = {
  websiteId: string
  source: {
    storage: string
    fields: string[]
    pages: number
    truncated: boolean
    siteHost: string | null
  }
  summary: {
    pages: number
    canonical: {
      missing: number
      self: number
      inInventory: number
      outsideInventory: number
      external: number
      invalid: number
    }
    hreflang: { pagesWithAlternates: number; entries: number; problems: number }
    storedLinkVerdicts: { analysed: number; needsSite: number; unanalysed: number }
  }
  graph: {
    state: string
    available: boolean
    metrics: string[]
    reason: string
    needs: string[]
    limits: string[]
  }
  pages: LinkPage[]
}
