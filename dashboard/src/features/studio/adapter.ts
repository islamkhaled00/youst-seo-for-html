/**
 * Analysis → inspector model. One adapter, no second engine.
 *
 * The product's analysis route returns `checks.seo` / `checks.readability` (each row carrying the
 * component's id, state, score, `hasScore` and its sentence) plus `recommendations` and
 * `measurements`. This module only *arranges* what arrived:
 *
 *   - the contract's group order: problems → improvements → good;
 *   - the current value from the same response's measurements (words, characters, title width);
 *   - the suggested fix from `recommendations` (the product's own hint, falling back to the row's
 *     sentence — a row that arrives without a recommendation is shown with no fix, never with one
 *     this file invented);
 *   - a draft patch only where the change is deterministic and reversible: insert an H1 carrying
 *     the page title when the engine says the H1 is missing, or add the keyphrase to a title or a
 *     description that the engine reports as missing it.
 *
 * `group` is derived from the engine's rating, never from a keyword in the sentence.
 */
import type { AnalysisCheck, AnalysisResponse } from './api'

export type FindingGroup = 'problems' | 'improvements' | 'good'
export type StudioField = 'title' | 'description' | 'keyphrase' | 'heading' | 'body' | 'image' | 'link' | 'none'

export type DraftPatch = {
  kind: 'set-title' | 'set-description' | 'insert-h1'
  field: 'title' | 'description' | 'body'
  label: 'st.patch.setTitle' | 'st.patch.setDescription' | 'st.patch.insertH1'
  before: string
  after: string
}

export type Finding = {
  key: string
  id: string
  group: FindingGroup
  category: 'seo' | 'readability'
  rating: string
  score: number | null
  hasScore: boolean
  /** A measured value for this check, from the response's own measurements. */
  current: string
  /** The engine's state/score/source, or its detail sentence when a build supplies one. */
  explanation: string
  /** The product's recommendation for this check, or '' when it returned none. */
  fix: string
  source: string
  field: StudioField
  patch?: DraftPatch
}

export type FindingsModel = {
  groups: Record<FindingGroup, Finding[]>
  counts: Record<FindingGroup, number>
}

export type DraftMeta = {
  title: string
  description: string
  keyphrase: string
}

const FIELD_OF: Record<string, StudioField> = {
  title: 'title',
  description: 'description',
  h1: 'heading',
  emptyHeadings: 'heading',
  contentLength: 'body',
  readability: 'body',
  images: 'image',
  links: 'link',
  siteWideChecks: 'none',
}

export function groupOf(check: AnalysisCheck): FindingGroup {
  if (check.rating === 'bad') return 'problems'
  if (check.rating === 'good') return 'good'
  return 'improvements'
}

function currentOf(check: AnalysisCheck, analysis: AnalysisResponse, meta: DraftMeta): string {
  const m = analysis.measurements
  const titleLen = String(meta.title || '').length
  const descLen = String(meta.description || '').length
  switch (check.id) {
    case 'title': {
      const width = m.titleWidth === null || m.titleWidth === undefined ? '' : ' · ' + Math.round(m.titleWidth) + 'px'
      return titleLen + ' chars' + width
    }
    case 'description':
      return descLen + ' chars'
    case 'contentLength':
      return String(m.words) + ' words'
    case 'h1':
    case 'emptyHeadings':
      return String(check.state || check.rating)
    default:
      if (check.id.startsWith('keyphrase:')) return String(check.state || check.rating)
      if (check.score !== null && check.score !== undefined) return Math.round(check.score) + '%'
      return String(check.state || check.rating)
  }
}

function explanationOf(check: AnalysisCheck): string {
  const withDetail = check as AnalysisCheck & { detail?: string; explanation?: string }
  const detail = withDetail.explanation || withDetail.detail
  const facts = [
    check.state ? 'state ' + check.state : null,
    check.score !== null && check.score !== undefined ? 'score ' + Math.round(check.score) : null,
    check.source ? 'source ' + check.source : null,
  ].filter(Boolean)
  const line = facts.join(' · ')
  return detail ? detail + (line ? ' (' + line + ')' : '') : line
}

function fixOf(check: AnalysisCheck, analysis: AnalysisResponse): string {
  const withText = check as AnalysisCheck & { recommendation?: string; fix?: string; suggestion?: string }
  if (withText.fix) return String(withText.fix)
  if (withText.suggestion) return String(withText.suggestion)
  if (withText.recommendation) return String(withText.recommendation)
  const row = (analysis.recommendations || []).find((r) => r && r.id === check.id)
  if (row && row.hint) return String(row.hint)
  // The engine's row carries its recommendation in `text`; a recommendation-only response is still
  // a real suggested fix. It is only ever empty when the build sent nothing for this id.
  return String(check.text || '')
}

function patchOf(check: AnalysisCheck, meta: DraftMeta, doc: { hasH1: boolean }): DraftPatch | undefined {
  // `packChecks` on the wire keeps rating/score/text but not the engine's state; the rating is the
  // same verdict, and the draft itself says whether an H1 exists, so neither is guessed.
  const bad = check.rating === 'bad' || check.state === 'missing' || check.state === 'bad'
  if (check.id === 'h1' && bad && !doc.hasH1 && meta.title.trim()) {
    return {
      kind: 'insert-h1',
      field: 'body',
      label: 'st.patch.insertH1',
      before: '',
      after: '# ' + meta.title.trim(),
    }
  }
  if (!check.id.startsWith('keyphrase:')) return undefined
  const phrase = check.id.slice('keyphrase:'.length).trim()
  if (!phrase) return undefined
  const has = (text: string) => String(text || '').toLowerCase().includes(phrase.toLowerCase())
  if (meta.title && !has(meta.title) && bad) {
    return {
      kind: 'set-title',
      field: 'title',
      label: 'st.patch.setTitle',
      before: meta.title,
      after: meta.title.replace(/\s+$/, '') + ' — ' + phrase,
    }
  }
  if (meta.description && !has(meta.description) && bad) {
    return {
      kind: 'set-description',
      field: 'description',
      label: 'st.patch.setDescription',
      before: meta.description,
      after: meta.description.replace(/\s+$/, '') + ' — ' + phrase,
    }
  }
  return undefined
}

/**
 * Build the three groups from one analysis response.
 *
 * `doc.hasH1` comes from the draft the analysis was run on — without it, an "insert an H1" patch
 * could be offered for a document that already has one.
 */
export function buildFindings(analysis: AnalysisResponse, meta: DraftMeta, doc: { hasH1: boolean }): FindingsModel {
  const rows: Finding[] = []
  const checks: { category: 'seo' | 'readability'; check: AnalysisCheck }[] = [
    ...(analysis.checks?.seo || []).map((check) => ({ category: 'seo' as const, check })),
    ...(analysis.checks?.readability || []).map((check) => ({ category: 'readability' as const, check })),
  ]
  for (const { category, check } of checks) {
    if (!check || !check.id) continue
    rows.push({
      key: category + ':' + check.id,
      id: check.id,
      group: groupOf(check),
      category,
      rating: String(check.rating || ''),
      score: check.score,
      hasScore: check.hasScore !== false,
      current: currentOf(check, analysis, meta),
      explanation: explanationOf(check),
      fix: fixOf(check, analysis),
      source: String(check.source || ''),
      field: check.id.startsWith('keyphrase:') ? 'keyphrase' : FIELD_OF[check.id] || 'none',
      patch: patchOf(check, meta, doc),
    })
  }

  const groups: Record<FindingGroup, Finding[]> = { problems: [], improvements: [], good: [] }
  for (const row of rows) groups[row.group].push(row)
  // Stable within a group: highest score first in problems is wrong (a problem scores low), so
  // order by the engine's score ascending for problems, descending elsewhere; unscored keeps the
  // engine's own order at the end.
  groups.problems.sort((a, b) => rank(a) - rank(b))
  groups.improvements.sort((a, b) => rank(b) - rank(a))
  groups.good.sort((a, b) => rank(b) - rank(a))

  return {
    groups,
    counts: {
      problems: groups.problems.length,
      improvements: groups.improvements.length,
      good: groups.good.length,
    },
  }
}

function rank(f: Finding): number {
  return f.score === null || f.score === undefined ? -1 : f.score
}

export type SearchAppearance = {
  breadcrumb: string
  displayUrl: string
  title: string
  description: string
  titleWidth: number | null
  titleWidthEstimate: boolean
  titleChars: number
  descriptionChars: number
}

/** What a result shows: the site, the path, the title and the description, with measured widths. */
export function searchAppearance(args: {
  title: string
  description: string
  url: string | null
  siteName: string
  siteUrl: string
  titleWidth: number | null
  titleWidthEstimate: boolean
}): SearchAppearance {
  const path = (() => {
    const value = String(args.url || '')
    if (!value) return '/'
    try {
      return new URL(value).pathname || '/'
    } catch {
      return value.startsWith('/') ? value : '/' + value
    }
  })()
  const host = (() => {
    try {
      return new URL(args.siteUrl).host
    } catch {
      return args.siteName || ''
    }
  })()
  const segments = path.split('/').filter(Boolean)
  return {
    breadcrumb: [host, ...segments.map(decodeURIComponent)].filter(Boolean).join(' › '),
    displayUrl: host + path,
    title: args.title || '',
    description: args.description || '',
    titleWidth: args.titleWidth,
    titleWidthEstimate: args.titleWidthEstimate,
    titleChars: args.title.length,
    descriptionChars: args.description.length,
  }
}
