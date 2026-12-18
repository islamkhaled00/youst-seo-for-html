/**
 * The SEO Assistant — a standalone component, mounted by whatever shell owns the document.
 *
 * It takes **props only** (an analysis response, a draft snapshot, callbacks) and owns nothing
 * else: no route, no fetch, no store. That is what lets the Studio's shell mount it beside its
 * editor while this file stays testable on its own screen.
 *
 * The grouping, the counts, the scores, the catalogue names, the `why` sentences, the location of
 * each finding and the suggested fixes all come from `RankMadarAnalysis` (`analysis-layer.ts`).
 * This file adds presentation and four callbacks: highlight, jump-to-field, preview, apply.
 *
 * Rules it keeps, because breaking them is how an SEO panel starts lying:
 *   • a score the engine did not send is `—`, never 0;
 *   • `not_applicable` / `needs_info` are their own groups, never "passing";
 *   • an apply goes to the draft through `onApplyChange` and then asks for a re-analysis — the
 *     findings on screen are always findings from a response the server actually produced;
 *   • "unavailable" is a state of its own: a 503 renders a panel, not an empty list of problems.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import {
  buildModel,
  draftChangeFor,
  fixKindText,
  fixText,
  layerText,
  stateText,
  type AssistantModel,
  type DraftChange,
  type Finding,
  type FindingLocation,
  type Group,
  type Scope,
} from './analysis-layer'
import { AppearancePreview } from './appearance-preview'
import { useAssistantT } from './messages'

export type AssistantStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error'

export type AssistantDraft = {
  title?: string
  description?: string
  slug?: string
  content?: string
  keyphrase?: string
  headings?: string[]
  images?: { src?: string; alt?: string | null; selector?: string | null; altSelector?: string | null }[]
  url?: string | null
}

export type AssistantFailure = {
  status?: number
  code?: string
  message?: string
}

export type SeoAssistantProps = {
  /** The `POST …/analysis` response, verbatim. `null` means "no analysis yet". */
  analysis: unknown
  status: AssistantStatus
  /** What the author is looking at right now — the model locates findings inside it. */
  draft: AssistantDraft
  /** `measurements.titleWidth` from the same response; null when the engine sent none. */
  measuredTitleWidth?: number | null
  baseUrl?: string | null
  /** Language override; defaults to the dashboard's current language. */
  lang?: 'ar' | 'en'
  failure?: AssistantFailure | null
  /** True while a re-analysis is in flight after an apply. */
  reanalysing?: boolean
  onReanalyze?: () => void
  /** Applies a proposed value to the *draft* — never to the published page. */
  onApplyChange?: (change: DraftChange) => void
  /** Moves the caret / scrolls to where a finding lives. */
  onJumpField?: (location: FindingLocation, finding: Finding) => void
  /** Same location, without moving focus: a transient highlight. */
  onHighlightField?: (location: FindingLocation, finding: Finding) => void
  className?: string
}

const TONE: Record<string, string> = {
  bad: 'text-status-bad',
  ok: 'text-status-warning',
  good: 'text-status-good',
  info: 'text-muted-foreground',
  none: 'text-muted-foreground',
}

const GROUP_BADGE: Record<string, 'destructive' | 'outline' | 'secondary'> = {
  problems: 'destructive',
  improvements: 'outline',
  good: 'secondary',
  not_applicable: 'outline',
  needs_info: 'outline',
}

export function SeoAssistant(props: SeoAssistantProps) {
  const { lang: appLang } = useI18n()
  const lang = props.lang || appLang || 'en'
  const tt = useAssistantT()

  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [previewed, setPreviewed] = useState<string | null>(null)
  const [appliedAt, setAppliedAt] = useState<string | null>(null)
  const lastAnalysis = useRef<unknown>(null)

  // A new response is the only thing that clears "applied but the numbers are old".
  useEffect(() => {
    if (props.analysis !== lastAnalysis.current) {
      lastAnalysis.current = props.analysis
      setAppliedAt(null)
    }
  }, [props.analysis])

  const model = useMemo<AssistantModel | null>(() => {
    try {
      return buildModel(props.analysis, {
        lang,
        title: props.draft.title,
        description: props.draft.description,
        slug: props.draft.slug,
        content: props.draft.content,
        keyphrase: props.draft.keyphrase,
        headings: props.draft.headings,
        images: props.draft.images,
      })
    } catch {
      return null
    }
  }, [props.analysis, props.draft, lang])

  const toggleGroup = useCallback((key: string, fallback: boolean) => {
    setExpanded((current) => ({ ...current, [key]: !(current[key] ?? fallback) }))
  }, [])

  const apply = useCallback(
    (finding: Finding) => {
      const change = draftChangeFor(finding)
      if (!change) return
      props.onApplyChange?.(change)
      setAppliedAt(new Date().toISOString())
      props.onReanalyze?.()
    },
    [props],
  )

  const ready = props.status === 'ready' && model && model.available

  return (
    <section
      className={'grid min-w-0 gap-4 ' + (props.className || '')}
      data-testid='seo-assistant'
      data-status={props.status}
      data-available={ready ? '1' : '0'}
      data-lang={lang}
      aria-labelledby='as-heading'
    >
      <header className='flex flex-wrap items-start justify-between gap-2'>
        <div className='grid gap-0.5'>
          <h2 id='as-heading' className='text-base font-semibold'>
            {tt('as.title')}
          </h2>
          <p className='max-w-2xl text-[11px] text-muted-foreground'>{tt('as.subtitle')}</p>
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          {ready ? (
            <span className='text-[11px] text-muted-foreground tabular-nums' data-testid='assistant-counts'>
              {tt('as.scope.counts', {
                problems: model.counts.problems,
                improvements: model.counts.improvements,
                good: model.counts.good,
              })}
            </span>
          ) : null}
          <Button
            size='sm'
            variant='outline'
            onClick={() => props.onReanalyze?.()}
            disabled={props.status === 'loading' || props.reanalysing}
            data-testid='assistant-reanalyse'
          >
            <RefreshCw
              className={props.status === 'loading' || props.reanalysing ? 'size-3 animate-spin' : 'size-3'}
              aria-hidden='true'
            />
            {props.status === 'loading' || props.reanalysing ? tt('as.reanalysing') : tt('as.reanalyse')}
          </Button>
        </div>
      </header>

      {applyNote(appliedAt, props.reanalysing, tt)}

      {/* ---- the states that are not "a list of findings" ---- */}
      {props.status === 'idle' ? (
        <Panel tone='neutral' title={tt('as.idle')} body={tt('as.idleBody')} testId='assistant-idle' />
      ) : null}

      {props.status === 'loading' ? (
        <div
          className='flex items-center gap-2 rounded-xl border border-dashed p-4 text-sm'
          role='status'
          aria-live='polite'
          data-testid='assistant-loading'
        >
          <Loader2 className='size-4 animate-spin' aria-hidden='true' />
          <span>{tt('as.loading')}</span>
          <span className='text-[11px] text-muted-foreground'>{tt('as.loadingBody')}</span>
        </div>
      ) : null}

      {props.status === 'unavailable' ? (
        <Panel
          tone='bad'
          title={tt('as.unavailable')}
          body={tt('as.unavailableBody')}
          testId='assistant-unavailable'
          detail={failureLine(props.failure)}
          action={
            props.onReanalyze ? (
              <Button size='sm' variant='outline' onClick={() => props.onReanalyze?.()}>
                {tt('as.retry')}
              </Button>
            ) : null
          }
        />
      ) : null}

      {props.status === 'forbidden' ? (
        <Panel
          tone='bad'
          title={tt('as.forbidden')}
          body={tt('as.forbiddenBody')}
          testId='assistant-forbidden'
          detail={failureLine(props.failure)}
        />
      ) : null}

      {props.status === 'error' ? (
        <Panel
          tone='bad'
          title={tt('as.error')}
          body={tt('as.unavailableBody')}
          testId='assistant-error'
          detail={failureLine(props.failure)}
          action={
            props.onReanalyze ? (
              <Button size='sm' variant='outline' onClick={() => props.onReanalyze?.()}>
                {tt('as.retry')}
              </Button>
            ) : null
          }
        />
      ) : null}

      {props.status === 'ready' && model && !model.available ? (
        <Panel tone='neutral' title={tt('as.empty.total')} body={tt('as.empty.totalBody')} testId='assistant-empty' />
      ) : null}

      {ready && model ? (
        <>
          <AppearancePreview
            draft={props.draft}
            baseUrl={props.baseUrl}
            measuredTitleWidth={props.measuredTitleWidth ?? null}
          />

          <div className='grid gap-3 xl:grid-cols-2'>
            {model.scopes.map((scope) => (
              <ScopePanel
                key={scope.key}
                scope={scope}
                lang={lang}
                tt={tt}
                expanded={expanded}
                onToggle={toggleGroup}
                previewed={previewed}
                onPreview={(id) => setPreviewed((current) => (current === id ? null : id))}
                onApply={apply}
                onHighlight={props.onHighlightField}
                onJump={props.onJumpField}
                canApply={Boolean(props.onApplyChange)}
              />
            ))}
          </div>

          <p className='text-[11px] text-muted-foreground'>{tt('as.draftOnly')}</p>
        </>
      ) : null}
    </section>
  )
}

/* ------------------------------------------------------------------ scope ---- */

function ScopePanel({
  scope,
  lang,
  tt,
  expanded,
  onToggle,
  previewed,
  onPreview,
  onApply,
  onHighlight,
  onJump,
  canApply,
}: {
  scope: Scope
  lang: 'ar' | 'en'
  tt: ReturnType<typeof useAssistantT>
  expanded: Record<string, boolean>
  onToggle: (key: string, fallback: boolean) => void
  previewed: string | null
  onPreview: (id: string) => void
  onApply: (finding: Finding) => void
  onHighlight?: (location: FindingLocation, finding: Finding) => void
  onJump?: (location: FindingLocation, finding: Finding) => void
  canApply: boolean
}) {
  const score = scope.score
  return (
    <section
      className='grid min-w-0 content-start gap-2 rounded-xl border bg-card p-3'
      data-testid={'assistant-scope-' + scope.key}
      data-scope={scope.key}
      aria-labelledby={'as-scope-' + scope.key}
    >
      <div className='flex flex-wrap items-baseline justify-between gap-2'>
        <h3 id={'as-scope-' + scope.key} className='text-sm font-semibold'>
          {scope.label}
        </h3>
        <p className='flex items-baseline gap-2 text-[11px] text-muted-foreground' data-testid='assistant-scope-score'>
          <b className={'text-base tabular-nums ' + (score.available ? TONE[score.rating || 'ok'] || '' : '')}>
            {score.available ? Math.round(score.value ?? 0) : tt('as.score.unavailable')}
          </b>
          <span>
            {score.available
              ? stateText(lang, score.rating || 'stateOk')
              : stateText(lang, 'unavailable')}
          </span>
          {score.source ? <span className='text-muted-foreground/80'>{tt('as.score.by', { source: score.source })}</span> : null}
        </p>
      </div>
      <p className='text-[11px] text-muted-foreground'>{scope.hint}</p>

      <ol className='grid gap-2' data-testid='assistant-groups'>
        {scope.groups.map((group) => (
          <GroupBlock
            key={group.key}
            scope={scope.key}
            group={group}
            lang={lang}
            tt={tt}
            open={expanded[scope.key + ':' + group.key] ?? group.defaultExpanded}
            onToggle={() => onToggle(scope.key + ':' + group.key, group.defaultExpanded)}
            previewed={previewed}
            onPreview={onPreview}
            onApply={onApply}
            onHighlight={onHighlight}
            onJump={onJump}
            canApply={canApply}
          />
        ))}
      </ol>
    </section>
  )
}

function GroupBlock({
  scope,
  group,
  lang,
  tt,
  open,
  onToggle,
  previewed,
  onPreview,
  onApply,
  onHighlight,
  onJump,
  canApply,
}: {
  scope: string
  group: Group
  lang: 'ar' | 'en'
  tt: ReturnType<typeof useAssistantT>
  open: boolean
  onToggle: () => void
  previewed: string | null
  onPreview: (id: string) => void
  onApply: (finding: Finding) => void
  onHighlight?: (location: FindingLocation, finding: Finding) => void
  onJump?: (location: FindingLocation, finding: Finding) => void
  canApply: boolean
}) {
  const listId = 'as-list-' + scope + '-' + group.key
  return (
    <li
      className='rounded-lg border'
      data-testid={'assistant-group-' + scope + '-' + group.key}
      data-group={group.key}
      data-count={group.count}
      data-open={open ? '1' : '0'}
      data-tone={group.tone}
    >
      <button
        type='button'
        className='flex w-full flex-wrap items-center gap-2 px-2.5 py-2 text-start'
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={listId}
        data-testid='assistant-group-toggle'
      >
        <span className={'size-2 shrink-0 rounded-full ' + dotClass(group.tone)} aria-hidden='true' />
        <span className='text-xs font-semibold'>{tt(('as.group.' + group.key) as 'as.group.problems')}</span>
        <span className='min-w-0 flex-1 truncate text-[11px] text-muted-foreground'>{group.hint}</span>
        <Badge variant={GROUP_BADGE[group.key] || 'outline'} className='text-[10px] tabular-nums' data-testid='assistant-group-count'>
          {group.count}
        </Badge>
      </button>

      {open ? (
        group.count === 0 ? (
          <p className='border-t px-2.5 py-2 text-[11px] text-muted-foreground'>{tt('as.group.empty')}</p>
        ) : (
          <ul id={listId} className='grid gap-1.5 border-t p-1.5'>
            {group.findings.map((finding) => (
              <FindingRow
                key={finding.id}
                finding={finding}
                lang={lang}
                tt={tt}
                open={previewed === finding.id}
                onPreview={() => onPreview(finding.id)}
                onApply={() => onApply(finding)}
                onHighlight={onHighlight}
                onJump={onJump}
                canApply={canApply}
              />
            ))}
          </ul>
        )
      ) : null}
    </li>
  )
}

function dotClass(tone: string): string {
  if (tone === 'bad') return 'bg-status-bad'
  if (tone === 'ok') return 'bg-status-warning'
  if (tone === 'good') return 'bg-status-good'
  if (tone === 'info') return 'bg-muted-foreground'
  return 'bg-border'
}

/* ------------------------------------------------------------------ finding ---- */

function FindingRow({
  finding,
  lang,
  tt,
  open,
  onPreview,
  onApply,
  onHighlight,
  onJump,
  canApply,
}: {
  finding: Finding
  lang: 'ar' | 'en'
  tt: ReturnType<typeof useAssistantT>
  open: boolean
  onPreview: () => void
  onApply: () => void
  onHighlight?: (location: FindingLocation, finding: Finding) => void
  onJump?: (location: FindingLocation, finding: Finding) => void
  canApply: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const fix = finding.fix
  const change = draftChangeFor(finding)
  const location = finding.location

  return (
    <li
      className='rounded-md border bg-background/60 px-2 py-1.5'
      data-testid='assistant-finding'
      data-finding-id={finding.id}
      data-group={finding.group}
      data-check={finding.baseId}
      data-expanded={expanded ? '1' : '0'}
    >
      <button
        type='button'
        className='flex w-full flex-wrap items-center gap-2 text-start'
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        data-testid='assistant-finding-toggle'
      >
        <Badge variant={GROUP_BADGE[finding.group] || 'outline'} className='text-[10px]'>
          {stateText(lang, finding.state)}
        </Badge>
        <strong className='min-w-0 truncate text-xs font-medium'>{finding.name}</strong>
        <code className='shrink-0 text-[10px] text-muted-foreground' data-testid='assistant-finding-check'>
          {finding.id}
        </code>
        {finding.source ? (
          <span className='shrink-0 text-[10px] text-muted-foreground/80'>
            <bdi dir='ltr'>{finding.source}</bdi>
          </span>
        ) : null}
        <span className='min-w-0 flex-1 truncate text-[11px] text-muted-foreground' data-testid='assistant-finding-result'>
          {finding.result || tt('as.finding.none')}
        </span>
      </button>

      {expanded ? (
        <div className='mt-1.5 grid gap-2 border-t pt-1.5 text-[11px]'>
          <div className='grid gap-0.5'>
            <span className='font-medium'>{tt('as.finding.current')}</span>
            <p className='text-muted-foreground' data-testid='assistant-finding-current'>
              {finding.result || tt('as.finding.none')}
            </p>
          </div>

          {finding.why ? (
            <div className='grid gap-0.5'>
              <span className='font-medium'>{finding.why ? layerText(lang, 'why') : ''}</span>
              <p className='text-muted-foreground' data-testid='assistant-finding-why'>
                {finding.why}
              </p>
            </div>
          ) : null}

          <div className='grid gap-0.5'>
            <span className='font-medium'>{tt('as.finding.detected')}</span>
            {finding.evidence.length ? (
              <ul className='flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground' data-testid='assistant-finding-evidence'>
                {finding.evidence.map((item, index) => (
                  <li key={index}>
                    {item.label ? <span className='text-muted-foreground/80'>{item.label} </span> : null}
                    <b className='tabular-nums'>{item.value}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <p className='text-muted-foreground'>{layerText(lang, 'detectedNone')}</p>
            )}
          </div>

          <p className='text-muted-foreground' data-testid='assistant-finding-location'>
            <span className='font-medium text-foreground'>{layerText(lang, 'location')} </span>
            {location ? location.label : layerText(lang, 'locationNone')}
          </p>

          {/* ---- the suggested fix ---- */}
          <div className='grid gap-1 rounded-md border border-dashed p-2' data-testid='assistant-finding-fix' data-fix-state={!fix ? 'none' : fix.available ? 'available' : 'unavailable'}>
            <span className='flex flex-wrap items-center gap-2 font-medium'>
              {tt('as.finding.fix')}
              {fix && fix.kind ? (
                <Badge variant='outline' className='text-[10px]'>
                  {fixKindText(lang, fix.kind)}
                </Badge>
              ) : null}
            </span>

            {!fix ? (
              <p className='text-muted-foreground'>
                {finding.group === 'good' ? layerText(lang, 'nothingToChange') : tt('as.finding.noFix')}
              </p>
            ) : !fix.available ? (
              <>
                <p className='text-muted-foreground' data-testid='assistant-finding-fix-reason'>
                  {fix.reason ? fixText(lang, fix.reason) : tt('as.finding.noFix')}
                </p>
                {fix.steps && fix.steps.length ? (
                  <>
                    <span className='font-medium'>{tt('as.finding.instructions')}</span>
                    <ul className='grid list-disc gap-0.5 ps-4 text-muted-foreground' data-testid='assistant-finding-fix-steps'>
                      {fix.steps.map((step, index) => (
                        <li key={index}>{fixText(lang, step)}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {fix.links && fix.links.length ? (
                  <>
                    <span className='font-medium'>{tt('as.finding.links')}</span>
                    <ul className='grid gap-0.5 text-muted-foreground'>
                      {fix.links.map((link, index) => (
                        <li key={index}>
                          <bdi dir='ltr'>{link.url || link.id}</bdi>
                          {link.title ? ' — ' + link.title : null}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <pre
                  className='max-h-32 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-1.5 text-[11px]'
                  dir='auto'
                  data-testid='assistant-finding-fix-value'
                >
                  {fix.value}
                </pre>
                <div className='flex flex-wrap gap-2'>
                  <Button size='sm' variant='outline' onClick={onPreview} data-testid='assistant-finding-preview'>
                    {open ? tt('as.finding.previewHide') : tt('as.finding.preview')}
                  </Button>
                  <Button size='sm' onClick={onApply} disabled={!canApply || !change} data-testid='assistant-finding-apply'>
                    {change ? tt('as.finding.apply') : tt('as.finding.applyBlocked')}
                  </Button>
                </div>
                {open ? (
                  <div className='rounded border bg-muted/40 p-1.5' data-testid='assistant-finding-preview-panel'>
                    <p className='text-muted-foreground'>
                      {change
                        ? layerText(lang, 'previewing') + ' · ' + change.field
                        : tt('as.finding.applyBlocked')}
                    </p>
                    <pre className='mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px]' dir='auto'>
                      {fix.value}
                    </pre>
                  </div>
                ) : null}
                {fix.notes && fix.notes.length ? (
                  <ul className='grid gap-0.5 text-muted-foreground'>
                    {fix.notes.map((note, index) => (
                      <li key={index}>{fixText(lang, note)}</li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}

            {fix && fix.facts && fix.facts.length ? (
              <p className='text-muted-foreground/90'>
                <span className='font-medium'>{tt('as.finding.facts')}: </span>
                {fix.facts.map((fact, index) => (
                  <span key={index}>
                    {index ? ' · ' : ''}
                    {fixText(lang, fact)}
                  </span>
                ))}
              </p>
            ) : null}
          </div>

          <div className='flex flex-wrap gap-2'>
            {location ? (
              <>
                <Button
                  size='sm'
                  variant='ghost'
                  onClick={() => onHighlight?.(location, finding)}
                  data-testid='assistant-finding-highlight'
                >
                  {tt('as.finding.highlight')}
                </Button>
                <Button size='sm' variant='ghost' onClick={() => onJump?.(location, finding)} data-testid='assistant-finding-jump'>
                  {tt('as.finding.jump')}
                </Button>
              </>
            ) : (
              <span className='text-muted-foreground' data-testid='assistant-finding-nojump'>
                {tt('as.finding.noJump')}
              </span>
            )}
          </div>
        </div>
      ) : null}
    </li>
  )
}

/* ------------------------------------------------------------------ panels ---- */

function Panel({
  tone,
  title,
  body,
  detail,
  action,
  testId,
}: {
  tone: 'bad' | 'neutral'
  title: string
  body: string
  detail?: string | null
  action?: React.ReactNode
  testId: string
}) {
  return (
    <div
      className={
        'grid gap-1 rounded-xl border p-4 ' +
        (tone === 'bad' ? 'border-status-bad/40 bg-status-bad/5' : 'border-dashed')
      }
      data-testid={testId}
      role='status'
    >
      <p className={'text-sm font-medium ' + (tone === 'bad' ? 'text-status-bad' : '')}>{title}</p>
      <p className='text-[11px] text-muted-foreground'>{body}</p>
      {detail ? (
        <p className='text-[11px] text-muted-foreground'>
          <bdi dir='ltr'>{detail}</bdi>
        </p>
      ) : null}
      {action ? <div className='mt-1'>{action}</div> : null}
    </div>
  )
}

function failureLine(failure?: AssistantFailure | null): string | null {
  if (!failure) return null
  const parts = [failure.status ? 'HTTP ' + failure.status : null, failure.code || null, failure.message || null]
  return parts.filter(Boolean).join(' · ') || null
}

function applyNote(
  appliedAt: string | null,
  reanalysing: boolean | undefined,
  tt: ReturnType<typeof useAssistantT>,
) {
  if (!appliedAt) return null
  return (
    <p
      className='rounded-md border border-dashed px-2 py-1 text-[11px] text-muted-foreground'
      role='status'
      aria-live='polite'
      data-testid='assistant-applied'
      data-reanalysing={reanalysing ? '1' : '0'}
    >
      {reanalysing ? tt('as.applied') : tt('as.appliedStale')}
    </p>
  )
}
