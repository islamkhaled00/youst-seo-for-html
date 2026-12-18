/**
 * The bridge to `RankMadarAnalysis` — the product's own analysis layer.
 *
 * `packages/rankmadar-editor/assets/analysis/{copy,recommend,render}.js` is the UX-E2 layer that
 * the embedded editor already ships. It owns everything that decides *meaning*:
 *
 *   • `rowsOf(analysis)`  — one row per assessment id, with state, rating, evidence and detail
 *   • `groupOf(row)`      — problems / improvements / good / not_applicable / needs_info
 *   • `model()`           — the whole renderable model: scopes (seo, readability), scores,
 *                           per-group counts, catalogue names and `why`, deterministic fixes
 *                           (`recommend.fixFor`), and where on the page each finding lives
 *   • `copy`              — every label, in Arabic and English
 *
 * The dashboard does **not** re-implement any of that: this module loads the three classic
 * scripts in their documented order (they register themselves on `globalThis.YoustAnalysis`) and
 * hands the typed surface to the React component. A second scoring implementation would drift
 * from the editor's, and two answers to "is this title bad" is a bug, not a feature.
 *
 * What is deliberately NOT reused: `render.html()` / `render.mount()`, the editor's own DOM view
 * and its `STYLES` stylesheet. The Studio renders with the dashboard's components and tokens
 * (STUDIO-CONTRACTS §2: no parallel stylesheet), while still taking every label and every
 * grouping decision from this module.
 */
import '@rankmadar/editor/assets/analysis/copy.js'
import '@rankmadar/editor/assets/analysis/recommend.js'
import '@rankmadar/editor/assets/analysis/render.js'

/* ------------------------------------------------------------------ model types ---- */

/** The five groups, in the order the layer renders them. */
export type GroupKey = 'problems' | 'improvements' | 'good' | 'not_applicable' | 'needs_info'

export type FindingLocation = {
  kind: 'field' | 'content' | 'image' | string
  field?: string | null
  selector?: string | null
  label: string
  line?: number | null
  paragraph?: number | null
  index?: number
}

export type FixStep = { key: string; params?: Record<string, string | number> }

export type FindingFix = {
  kind: string
  available: boolean
  target?: {
    type: 'field' | 'content' | 'image' | 'none' | string
    field?: string
    op?: 'replace' | 'insert' | 'append'
    find?: string
    at?: string
    index?: number
    selector?: string | null
  }
  value?: string
  reason?: { key: string; params?: Record<string, string | number | undefined> }
  steps?: FixStep[]
  facts?: FixStep[]
  notes?: FixStep[]
  links?: { url: string | null; title?: string | null; id?: string | null }[]
  expected?: string
}

export type Evidence = { label: string; value: string; raw?: boolean }

export type Finding = {
  id: string
  baseId: string
  scope: string
  state: string | null
  rating: string | null
  score: number | null
  hasScore: boolean
  notCounted: boolean
  source: string | null
  group: GroupKey
  tone: string
  name: string
  why: string
  result: string
  evidence: Evidence[]
  location: FindingLocation | null
  fix: FindingFix | null
}

export type Group = {
  key: GroupKey
  tone: string
  label: string
  hint: string
  count: number
  collapsed: boolean
  defaultExpanded: boolean
  findings: Finding[]
}

export type ScopeCounts = {
  problems: number
  improvements: number
  good: number
  not_applicable: number
  needs_info: number
  total: number
}

export type ScopeScore = {
  scope: string
  label: string
  value: number | null
  available: boolean
  state: string | null
  rating: string | null
  source: string | null
}

export type Scope = {
  key: 'seo' | 'readability' | string
  label: string
  hint: string
  score: ScopeScore
  groups: Group[]
  counts: ScopeCounts
}

export type AssistantModel = {
  lang: 'ar' | 'en'
  direction: 'rtl' | 'ltr'
  available: boolean
  scopes: Scope[]
  counts: ScopeCounts
  findings: Finding[]
  scores: Record<string, ScopeScore>
  analysis: unknown
}

/** What the model needs from the draft to place a finding on the page. */
export type AnalysisContext = {
  lang: 'ar' | 'en'
  title?: string
  description?: string
  slug?: string
  content?: string
  keyphrase?: string
  headings?: string[]
  images?: { src?: string; alt?: string | null; selector?: string | null; altSelector?: string | null }[]
  sitePages?: { id?: string; url?: string; title?: string }[]
}

export type AnalysisLimits = {
  titlePx: number
  titleChars: number
  descPx: number
  descMinChars: number
  descMaxChars: number
  wordsFloor: number
  paraWords: number
}

type AnalysisNamespace = {
  copy: {
    copy: (lang: string, key: string, vars?: Record<string, unknown>) => string
    stateLabel: (lang: string, state: string) => string
    GROUPS: { key: GroupKey; tone: string; labelKey: string; hintKey: string; collapsed: boolean }[]
  }
  recommend: { LIMITS: AnalysisLimits; widthPx: (text: string) => number }
  render: {
    model: (analysis: unknown, ctx: Record<string, unknown>) => AssistantModel
    VERSION: string
  }
}

/* ------------------------------------------------------------------ access ---- */

/**
 * The namespace the three classic scripts register on, and its documented compatibility alias.
 *
 * `copy.js` → `globalThis.YoustAnalysis.copy`, and `render.js` also keeps
 * `RankMadarAnalysis` as an alias (the editor's `integrate.js` does the aliasing). Here the alias
 * is made on read, so either name works and the component refers to the canonical one.
 */
const NAMESPACE_KEY = 'RankMadarAnalysis'
const LEGACY_KEY = 'YoustAnalysis'

function namespace(): AnalysisNamespace | undefined {
  const scope = globalThis as unknown as Record<string, AnalysisNamespace | undefined>
  const loaded = scope[NAMESPACE_KEY] || scope[LEGACY_KEY]
  if (loaded && !scope[NAMESPACE_KEY]) scope[NAMESPACE_KEY] = loaded
  return loaded
}

/**
 * The loaded namespace. Throws rather than degrading: a screen that shows findings without the
 * layer that grouped them would be showing this session's opinion instead of the engine's.
 */
export function analysisLayer(): AnalysisNamespace {
  const loaded = namespace()
  if (!loaded || !loaded.render || !loaded.copy || !loaded.recommend) {
    throw new Error('RankMadarAnalysis is not loaded — the analysis layer failed to bundle')
  }
  return loaded
}

/** The engine's own limit constants, so a preview cuts where the engine measures. */
export function analysisLimits(): AnalysisLimits {
  return analysisLayer().recommend.LIMITS
}

/** One label, in the reader's language, from the module's own dictionary. */
export function layerText(lang: 'ar' | 'en', key: string, vars?: Record<string, unknown>): string {
  return analysisLayer().copy.copy(lang, key, vars)
}

/** A state label (`good`, `overused`, …) in this language. */
export function stateText(lang: 'ar' | 'en', state: string | null | undefined): string {
  return analysisLayer().copy.stateLabel(lang, String(state || 'unavailable'))
}

/**
 * The model, straight from the layer. `analysis` is the route's response and nothing else:
 * an empty object is *not* turned into an empty result set here — the layer reports
 * `available: false` and the component renders its own "no analysis" state.
 */
export function buildModel(analysis: unknown, ctx: AnalysisContext): AssistantModel {
  const layer = analysisLayer()
  const context: Record<string, unknown> = {
    lang: ctx.lang,
    title: ctx.title ?? '',
    description: ctx.description ?? '',
    slug: ctx.slug ?? '',
    content: ctx.content ?? '',
    keyphrase: ctx.keyphrase ?? '',
    headings: ctx.headings ?? [],
    images: ctx.images,
    sitePages: ctx.sitePages,
  }
  return layer.render.model(analysis, context)
}

/**
 * A fix step / reason rendered in the reader's language. A parameter whose name ends in `Key`
 * names another copy entry (the layer's own convention), so it is resolved here instead of
 * leaking a raw key into the screen.
 */
export function fixText(
  lang: 'ar' | 'en',
  entry: { key: string; params?: Record<string, unknown> } | null | undefined,
): string {
  if (!entry) return ''
  const params: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(entry.params || {})) {
    params[name] = name.slice(-3) === 'Key' && typeof value === 'string' ? layerText(lang, value) : value
  }
  return layerText(lang, entry.key, params)
}

/** `fixShorterTitle` — the layer's label for a fix kind (`fixKind` + capitalised kind). */
export function fixKindText(lang: 'ar' | 'en', kind: string | null | undefined): string {
  if (!kind) return ''
  return layerText(lang, 'fix' + kind.charAt(0).toUpperCase() + kind.slice(1))
}

/** Where a fix writes, in the vocabulary the host's `onApplyChange` speaks. */
export type DraftChange = {
  /** the field a draft edit targets: title, description, slug, content, keyphrase */
  field: string
  value: string
  op: 'replace' | 'insert' | 'append'
  find?: string
  at?: string
  /** the assessment that proposed it — the host can log or style per check */
  checkId: string
  kind: string
}

/**
 * A fix's `target` → a draft change, or `null` when the fix is not an edit this component may
 * make (an instructional fix, a link suggestion, an image selector the host does not own).
 * Nothing is invented: the value and the anchor both come from `recommend.fixFor`.
 */
export function draftChangeFor(finding: Finding): DraftChange | null {
  const fix = finding.fix
  if (!fix || !fix.available || !fix.target) return null
  if (fix.target.type === 'none') return null
  const field = fix.target.field || (fix.target.type === 'content' ? 'content' : '')
  const value = String(fix.value ?? '')
  if (!field || !value) return null
  const op = fix.target.op === 'insert' || fix.target.op === 'append' ? fix.target.op : 'replace'
  return { field, value, op, find: fix.target.find, at: fix.target.at, checkId: finding.id, kind: fix.kind }
}

/** True when the layer itself produced a model for this response. */
export function isAnalysisResponse(analysis: unknown): boolean {
  try {
    return buildModel(analysis, { lang: 'en' }).available
  } catch {
    return false
  }
}

/**
 * Cut a string where the engine's own width model says a result would cut it.
 *
 * The width comes from `recommend.widthPx` — the same nominal per-character model the engine
 * scores titles with — so the preview is not a second, invented measure. The returned text is
 * what fits; `cut` says whether anything was dropped, and `width` is the full string's width.
 */
export function cutAtWidth(text: string, limitPx: number): { text: string; cut: boolean; width: number } {
  const layer = analysisLayer()
  const full = String(text ?? '')
  const width = layer.recommend.widthPx(full)
  if (!Number.isFinite(limitPx) || limitPx <= 0 || width <= limitPx) return { text: full, cut: false, width }
  let at = full.length
  for (let i = 1; i <= full.length; i++) {
    if (layer.recommend.widthPx(full.slice(0, i)) > limitPx) {
      at = Math.max(1, i - 1)
      break
    }
  }
  return { text: full.slice(0, at).trimEnd(), cut: true, width }
}
