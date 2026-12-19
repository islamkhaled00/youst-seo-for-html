/**
 * The audit's URL state.
 *
 * Filters, the sort and the "jump to a finding" target live in the query string, so a filtered
 * audit (or a single finding) is a link a colleague can open. The schema is permissive on
 * purpose: an unknown value in a hand-edited URL must degrade to the default, never crash the
 * screen — `resolveSearch` decides what is actually valid.
 *
 * Three filters because there are three axes: `analysis` (state or score band), `index` (the
 * directive) and `tech` (structural defects). A URL can carry any combination of them, which is
 * what lets a reader ask "never analysed AND noindex" and get exactly that set of pages.
 */
import { z } from 'zod'
import {
  ANALYSIS_IDS,
  INDEXABILITY_IDS,
  SORT_IDS,
  TECHNICAL_FILTER_IDS,
  type AnalysisFilter,
  type Indexability,
  type SortId,
  type TechnicalFilter,
} from './classify'

export const auditSearchSchema = z.object({
  /** website id, adopted as the shell's selection (same contract as /pages, /editor) */
  site: z.string().optional().catch(undefined),
  /** unanalysed | unscored | bad | ok | good */
  analysis: z.string().optional().catch(undefined),
  index: z.string().optional().catch(undefined),
  /** issues | clean */
  tech: z.string().optional().catch(undefined),
  sort: z.string().optional().catch(undefined),
  dir: z.string().optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  /** page id whose findings panel is open */
  row: z.string().optional().catch(undefined),
  /** `<pageId>::<scope>/<checkId>` — the single finding to scroll to and highlight */
  finding: z.string().optional().catch(undefined),
})

export type AuditSearch = z.infer<typeof auditSearchSchema>

export type ResolvedSearch = {
  analysis: AnalysisFilter | 'all'
  indexability: Indexability | 'all'
  technical: TechnicalFilter | 'all'
  sort: SortId
  dir: 'asc' | 'desc'
  text: string
  row: string | null
  finding: string | null
}

export const DEFAULT_SORT: SortId = 'score'
export const DEFAULT_DIR: 'asc' | 'desc' = 'asc'

const isAnalysis = (value: string | undefined): value is AnalysisFilter =>
  !!value && (ANALYSIS_IDS as readonly string[]).includes(value)
const isIndexability = (value: string | undefined): value is Indexability =>
  !!value && (INDEXABILITY_IDS as readonly string[]).includes(value)
const isTechnical = (value: string | undefined): value is TechnicalFilter =>
  !!value && (TECHNICAL_FILTER_IDS as readonly string[]).includes(value)
const isSort = (value: string | undefined): value is SortId => !!value && (SORT_IDS as readonly string[]).includes(value)

/** Turn whatever the URL carried into the values the screen can actually use. */
export function resolveSearch(search: AuditSearch): ResolvedSearch {
  return {
    analysis: isAnalysis(search.analysis) ? search.analysis : 'all',
    indexability: isIndexability(search.index) ? search.index : 'all',
    technical: isTechnical(search.tech) ? search.tech : 'all',
    sort: isSort(search.sort) ? search.sort : DEFAULT_SORT,
    dir: search.dir === 'desc' ? 'desc' : DEFAULT_DIR,
    text: (search.q || '').slice(0, 120),
    row: search.row || null,
    finding: search.finding || null,
  }
}

/** Drop empty values so the URL stays short and a cleared filter leaves no dead parameter. */
export function toSearch(next: Partial<ResolvedSearch>, current: ResolvedSearch): AuditSearch {
  const merged = { ...current, ...next }
  const out: AuditSearch = {}
  if (merged.analysis !== 'all') out.analysis = merged.analysis
  if (merged.indexability !== 'all') out.index = merged.indexability
  if (merged.technical !== 'all') out.tech = merged.technical
  if (merged.sort !== DEFAULT_SORT) out.sort = merged.sort
  if (merged.dir !== DEFAULT_DIR) out.dir = merged.dir
  if (merged.text.trim()) out.q = merged.text.trim()
  if (merged.row) out.row = merged.row
  if (merged.finding) out.finding = merged.finding
  return out
}
