/**
 * The SEO inspector: a resizable panel beside the document.
 *
 * Width is clamped to the contract's bounds (min 300px, max 45% of the workspace) in one function,
 * and the split handle is a real `separator` widget: focusable, arrow-key operable, Home/End for the
 * bounds, and `aria-valuenow` reporting the width in pixels. Pointer and keyboard share the same
 * clamp, so a drag can never produce a width a key press could not.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Flag, Gauge, Lightbulb, Search, Sparkles, Wand2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { formatNumber } from '@/lib/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useStudioT } from './messages'
import type { AnalysisResponse } from './api'
import type { DraftPatch, Finding, FindingGroup, FindingsModel, SearchAppearance } from './adapter'

export const INSPECTOR_MIN = 300
export const INSPECTOR_MAX_RATIO = 0.45
export const INSPECTOR_DEFAULT = 420

export function clampInspector(width: number, workspace: number): number {
  const max = Math.max(INSPECTOR_MIN, Math.floor(workspace * INSPECTOR_MAX_RATIO))
  return Math.min(Math.max(Math.round(width), INSPECTOR_MIN), max)
}

export function ResizeHandle({
  width,
  workspace,
  dir,
  onChange,
}: {
  width: number
  workspace: number
  dir: 'ltr' | 'rtl'
  onChange: (width: number) => void
}) {
  const tt = useStudioT()
  const max = Math.max(INSPECTOR_MIN, Math.floor(workspace * INSPECTOR_MAX_RATIO))
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  const step = (delta: number) => onChange(clampInspector(width + delta, workspace))

  return (
    <div
      role='separator'
      aria-orientation='vertical'
      aria-label={tt('st.inspector.resize')}
      aria-valuemin={INSPECTOR_MIN}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={width + 'px'}
      title={tt('st.inspector.resizeHint')}
      tabIndex={0}
      data-testid='studio-resize-handle'
      className={cn(
        'relative w-1.5 shrink-0 cursor-col-resize touch-none bg-border/60 transition-colors',
        'hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none',
        dragging && 'bg-primary/60'
      )}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { startX: event.clientX, startWidth: width }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        if (!drag.current) return
        const sign = dir === 'rtl' ? 1 : -1
        const next = drag.current.startWidth + sign * (event.clientX - drag.current.startX)
        onChange(clampInspector(next, workspace))
      }}
      onPointerUp={(event) => {
        drag.current = null
        setDragging(false)
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      }}
      onPointerCancel={() => {
        drag.current = null
        setDragging(false)
      }}
      onDoubleClick={() => onChange(clampInspector(INSPECTOR_DEFAULT, workspace))}
      onKeyDown={(event) => {
        const small = 16
        const large = 64
        if (event.key === 'ArrowLeft') {
          event.preventDefault()
          step(dir === 'rtl' ? -small : small)
        } else if (event.key === 'ArrowRight') {
          event.preventDefault()
          step(dir === 'rtl' ? small : -small)
        } else if (event.key === 'PageUp') {
          event.preventDefault()
          step(large)
        } else if (event.key === 'PageDown') {
          event.preventDefault()
          step(-large)
        } else if (event.key === 'Home') {
          event.preventDefault()
          onChange(clampInspector(INSPECTOR_MIN, workspace))
        } else if (event.key === 'End') {
          event.preventDefault()
          onChange(clampInspector(max, workspace))
        }
      }}
    />
  )
}

export type InspectorController = {
  meta: { title: string; description: string; keyphrase: string }
  onMetaChange: (field: 'title' | 'description' | 'keyphrase', value: string) => void
  metaDirty: boolean
  saving: boolean
  onSaveMetadata: () => void
  metaSavedAt: number | null
  metaError: string | null
  highlight: 'title' | 'description' | 'keyphrase' | 'heading' | 'body' | 'image' | 'link' | null
  appearance: SearchAppearance
  analysis: AnalysisResponse | null
  findings: FindingsModel | null
  analysisState: 'idle' | 'running' | 'ready' | 'error' | 'stale'
  analysisError: string | null
  onAnalyse: () => void
  onJump: (finding: Finding) => void
  onPreview: (finding: Finding) => void
}

export function StudioInspector({ controller }: { controller: InspectorController }) {
  const tt = useStudioT()
  const { lang } = useI18n()
  const c = controller

  return (
    <div className='flex min-h-0 flex-1 flex-col' data-testid='studio-inspector-body'>
      <div className='flex items-center justify-between gap-2 border-b px-3 py-2'>
        <h2 className='flex items-center gap-1.5 text-xs font-semibold'>
          <Gauge className='size-3.5 text-primary' aria-hidden='true' />
          {tt('st.inspector.title')}
        </h2>
        <ScorePill label={tt('st.analysis.score')} value={c.analysis?.scores.seo.score ?? null} rating={c.analysis?.scores.seo.rating} lang={lang} />
        <ScorePill
          label={tt('st.analysis.readability')}
          value={c.analysis?.scores.readability.score ?? null}
          rating={c.analysis?.scores.readability.rating}
          lang={lang}
        />
      </div>

      <div className='min-h-0 flex-1 overflow-y-auto'>
        <section className='border-b px-3 py-3' aria-labelledby='studio-meta-heading'>
          <div className='flex items-center justify-between gap-2'>
            <h3 id='studio-meta-heading' className='text-xs font-semibold'>
              {tt('st.metadata.title')}
            </h3>
            {c.metaDirty ? (
              <Badge variant='outline' className='text-[10px] text-status-warning'>
                {tt('st.metadata.dirty')}
              </Badge>
            ) : null}
          </div>
          <div className='mt-2 grid gap-2'>
            <div className='grid gap-1'>
              <Label htmlFor='studio-meta-title' className='text-[11px]'>
                {tt('st.metadata.titleField')}
              </Label>
              <Input
                id='studio-meta-title'
                data-testid='studio-meta-title'
                data-highlight={c.highlight === 'title' ? 'on' : undefined}
                className={cn('h-8 text-sm', c.highlight === 'title' && 'ring-2 ring-status-warning')}
                value={c.meta.title}
                onChange={(e) => c.onMetaChange('title', e.target.value)}
              />
            </div>
            <div className='grid gap-1'>
              <Label htmlFor='studio-meta-description' className='text-[11px]'>
                {tt('st.metadata.description')}
              </Label>
              <Textarea
                id='studio-meta-description'
                data-testid='studio-meta-description'
                data-highlight={c.highlight === 'description' ? 'on' : undefined}
                className={cn('min-h-16 text-sm', c.highlight === 'description' && 'ring-2 ring-status-warning')}
                value={c.meta.description}
                onChange={(e) => c.onMetaChange('description', e.target.value)}
              />
            </div>
            <div className='grid gap-1'>
              <Label htmlFor='studio-meta-keyphrase' className='text-[11px]'>
                {tt('st.metadata.keyphrase')}
              </Label>
              <Input
                id='studio-meta-keyphrase'
                data-testid='studio-meta-keyphrase'
                data-highlight={c.highlight === 'keyphrase' ? 'on' : undefined}
                className={cn('h-8 text-sm', c.highlight === 'keyphrase' && 'ring-2 ring-status-warning')}
                value={c.meta.keyphrase}
                onChange={(e) => c.onMetaChange('keyphrase', e.target.value)}
              />
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <Button size='sm' variant='outline' onClick={c.onSaveMetadata} disabled={c.saving || !c.metaDirty} data-testid='studio-save-metadata'>
                {c.saving ? tt('st.save.saving') : tt('st.metadata.save')}
              </Button>
              {c.metaSavedAt && !c.metaDirty ? (
                <span className='text-[11px] text-muted-foreground' data-testid='studio-meta-status'>
                  {tt('st.metadata.saved')}
                </span>
              ) : null}
              {c.metaError ? (
                <span className='text-[11px] text-status-bad' data-testid='studio-meta-error'>
                  {c.metaError}
                </span>
              ) : null}
            </div>
            <p className='text-[10px] leading-tight text-muted-foreground'>{tt('st.metadata.hint')}</p>
          </div>
        </section>

        <SearchAppearanceCard appearance={c.appearance} />

        <section className='border-b px-3 py-3' aria-labelledby='studio-analysis-heading'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h3 id='studio-analysis-heading' className='text-xs font-semibold'>
              {tt('st.analysis.title')}
            </h3>
            <Button
              size='sm'
              variant='secondary'
              onClick={c.onAnalyse}
              disabled={c.analysisState === 'running'}
              data-testid='studio-analyse'
            >
              <Sparkles className='size-3.5' />
              {c.analysisState === 'running' ? tt('st.analysis.running') : tt('st.analysis.run')}
            </Button>
          </div>
          <p className='mt-1 text-[10px] leading-tight text-muted-foreground'>{tt('st.analysis.note')}</p>
          {c.analysis ? (
            <div className='mt-2 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground'>
              <span>
                {tt('st.analysis.engine')}: <bdi dir='ltr'>{String(c.analysis.scores.seo.source || '—')}</bdi>
              </span>
              <span>
                {tt('st.analysis.language')}: <bdi dir='ltr'>{c.analysis.analysisLanguage}</bdi>
              </span>
            </div>
          ) : null}
          {c.analysisState === 'stale' ? (
            <p className='mt-2 text-[11px] text-status-warning' data-testid='studio-analysis-stale'>
              {tt('st.analysis.stale')}
            </p>
          ) : null}
          {c.analysisState === 'error' ? (
            <p className='mt-2 text-[11px] text-status-bad' data-testid='studio-analysis-error'>
              {tt('st.analysis.failed')}
              {c.analysisError ? ' — ' + c.analysisError : ''}
            </p>
          ) : null}
          {c.analysisState === 'idle' && !c.analysis ? (
            <p className='mt-2 text-[11px] text-muted-foreground'>{tt('st.analysis.empty')}</p>
          ) : null}
        </section>

        {c.findings ? (
          <div data-testid='studio-findings'>
            <FindingGroupSection
              group='problems'
              findings={c.findings.groups.problems}
              onJump={c.onJump}
              onPreview={c.onPreview}
            />
            <FindingGroupSection
              group='improvements'
              findings={c.findings.groups.improvements}
              onJump={c.onJump}
              onPreview={c.onPreview}
            />
            <FindingGroupSection group='good' findings={c.findings.groups.good} onJump={c.onJump} onPreview={c.onPreview} />
          </div>
        ) : null}
      </div>
    </div>
  )
}

function ScorePill({ label, value, rating, lang }: { label: string; value: number | null; rating?: string; lang: 'ar' | 'en' }) {
  const tone =
    rating === 'bad' ? 'border-status-bad/50 text-status-bad' : rating === 'good' ? 'border-status-good/50 text-status-good' : 'border-border'
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px]', tone)} title={label}>
      <span className='text-muted-foreground'>{label}</span>
      <b className='tabular-nums'>{value === null || value === undefined ? '—' : formatNumber(value, lang)}</b>
    </span>
  )
}

function SearchAppearanceCard({ appearance }: { appearance: SearchAppearance }) {
  const tt = useStudioT()
  return (
    <section className='border-b px-3 py-3' aria-labelledby='studio-search-heading' data-testid='studio-search-appearance'>
      <h3 id='studio-search-heading' className='flex items-center gap-1.5 text-xs font-semibold'>
        <Search className='size-3.5' aria-hidden='true' />
        {tt('st.search.title')}
      </h3>
      <div className='mt-2 rounded-lg border bg-card p-2.5'>
        <p dir='ltr' className='truncate text-start text-[11px] text-muted-foreground'>
          {appearance.breadcrumb}
        </p>
        <p dir='auto' className='mt-0.5 line-clamp-2 text-sm text-[#1a0dab] dark:text-[#8ab4f8]'>
          {appearance.title || '—'}
        </p>
        <p dir='auto' className='line-clamp-2 text-[11px] text-muted-foreground'>
          {appearance.description || '—'}
        </p>
      </div>
      <div className='mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground'>
        <span data-testid='studio-title-width'>
          {appearance.titleWidth === null ? '—' : Math.round(appearance.titleWidth) + 'px'} ·{' '}
          {appearance.titleWidthEstimate ? tt('st.search.estimate') : tt('st.search.measured')}
        </span>
        <span>{tt('st.search.titleChars', { n: appearance.titleChars })}</span>
        <span>{tt('st.search.descChars', { n: appearance.descriptionChars })}</span>
      </div>
      <p className='mt-1 text-[10px] leading-tight text-muted-foreground'>{tt('st.search.hint')}</p>
    </section>
  )
}

const GROUP_META: Record<
  FindingGroup,
  { label: 'st.group.problems' | 'st.group.improvements' | 'st.group.good'; hint: 'st.group.problemsHint' | 'st.group.improvementsHint' | 'st.group.goodHint'; icon: typeof Flag; tone: string }
> = {
  problems: { label: 'st.group.problems', hint: 'st.group.problemsHint', icon: Flag, tone: 'text-status-bad' },
  improvements: { label: 'st.group.improvements', hint: 'st.group.improvementsHint', icon: Lightbulb, tone: 'text-status-warning' },
  good: { label: 'st.group.good', hint: 'st.group.goodHint', icon: Sparkles, tone: 'text-status-good' },
}

function FindingGroupSection({
  group,
  findings,
  onJump,
  onPreview,
}: {
  group: FindingGroup
  findings: Finding[]
  onJump: (finding: Finding) => void
  onPreview: (finding: Finding) => void
}) {
  const tt = useStudioT()
  const meta = GROUP_META[group]
  const Icon = meta.icon
  return (
    <section className='border-b px-3 py-2' data-testid={'studio-group-' + group} data-group={group} data-count={findings.length}>
      <h3 className='flex items-center gap-1.5 text-xs font-semibold'>
        <Icon className={cn('size-3.5', meta.tone)} aria-hidden='true' />
        {tt(meta.label)}
        <Badge variant='secondary' className='ms-1 text-[10px] tabular-nums'>
          {findings.length}
        </Badge>
      </h3>
      <p className='mb-1 mt-0.5 text-[10px] leading-tight text-muted-foreground'>{tt(meta.hint)}</p>
      {findings.length === 0 ? (
        <p className='text-[11px] text-muted-foreground'>{tt('st.group.none')}</p>
      ) : (
        <ul className='grid gap-1.5'>
          {findings.map((finding) => (
            <FindingRow key={finding.key} finding={finding} onJump={onJump} onPreview={onPreview} />
          ))}
        </ul>
      )}
    </section>
  )
}

function FindingRow({ finding, onJump, onPreview }: { finding: Finding; onJump: (f: Finding) => void; onPreview: (f: Finding) => void }) {
  const tt = useStudioT()
  const [open, setOpen] = useState(false)
  const rowId = 'finding-' + finding.key.replace(/[^a-zA-Z0-9_-]/g, '-')
  const canJump = finding.field !== 'none'
  return (
    <li className='rounded-md border bg-card' data-testid='studio-finding' data-check-id={finding.id} data-rating={finding.rating}>
      <button
        type='button'
        className='flex w-full items-start gap-1.5 px-2 py-1.5 text-start'
        aria-expanded={open}
        aria-controls={rowId}
        onClick={() => setOpen((v) => !v)}
        data-testid='studio-finding-toggle'
      >
        <ChevronDown className={cn('mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden='true' />
        <span className='min-w-0 flex-1'>
          <bdi dir='ltr' className='block truncate font-mono text-[10px] text-muted-foreground'>
            {finding.id}
          </bdi>
          <span className='block truncate text-xs'>{finding.fix || finding.explanation}</span>
        </span>
        <span className='flex shrink-0 flex-col items-end gap-0.5'>
          <RatingBadge rating={finding.rating} />
          {finding.hasScore && finding.score !== null ? (
            <b className='text-[10px] tabular-nums text-muted-foreground'>{Math.round(finding.score)}</b>
          ) : (
            <span className='text-[9px] text-muted-foreground'>{tt('st.finding.notScored')}</span>
          )}
        </span>
      </button>
      <div id={rowId} hidden={!open} className='grid gap-1.5 border-t px-2 py-2 text-[11px]'>
        <Fact kind='check' label={tt('st.finding.check')} value={<bdi dir='ltr' className='font-mono'>{finding.id}</bdi>} />
        <Fact kind='current' label={tt('st.finding.current')} value={<span dir='auto'>{finding.current}</span>} />
        <Fact kind='explanation' label={tt('st.finding.explanation')} value={<span dir='auto'>{finding.explanation || '—'}</span>} />
        <Fact
          kind='fix'
          label={tt('st.finding.fix')}
          value={<span dir='auto'>{finding.fix || tt('st.finding.noFix')}</span>}
        />
        <div className='flex flex-wrap items-center gap-1.5 pt-0.5'>
          <Button
            size='sm'
            variant='outline'
            className='h-7 text-[11px]'
            disabled={!canJump}
            onClick={() => onJump(finding)}
            data-testid='studio-jump'
            title={canJump ? undefined : tt('st.finding.noField')}
          >
            {tt('st.finding.jump')}
          </Button>
          {finding.patch ? (
            <Button size='sm' className='h-7 text-[11px]' onClick={() => onPreview(finding)} data-testid='studio-preview-fix'>
              <Wand2 className='size-3.5' />
              {tt('st.finding.preview')}
            </Button>
          ) : null}
          <span className='ms-auto flex items-center gap-1 text-[10px] text-muted-foreground'>
            {finding.source ? (
              <bdi dir='ltr'>
                {tt('st.finding.source')}: {finding.source}
              </bdi>
            ) : null}
            {finding.category === 'readability' ? <span>· {tt('st.analysis.readability')}</span> : null}
          </span>
        </div>
      </div>
    </li>
  )
}

function Fact({ label, value, kind }: { label: string; value: React.ReactNode; kind: 'check' | 'current' | 'explanation' | 'fix' }) {
  return (
    <div className='grid gap-0.5' data-testid={'studio-fact-' + kind}>
      <span className='text-[10px] font-medium text-muted-foreground'>{label}</span>
      <span className='break-words'>{value}</span>
    </div>
  )
}

function RatingBadge({ rating }: { rating: string }) {
  const cls =
    rating === 'bad'
      ? 'border-status-bad/50 text-status-bad'
      : rating === 'good'
        ? 'border-status-good/50 text-status-good'
        : 'border-status-warning/50 text-status-warning'
  return (
    <Badge variant='outline' className={cn('text-[9px] font-normal uppercase', cls)}>
      {rating || '—'}
    </Badge>
  )
}

/** The preview-then-apply dialog: the diff is shown before the draft is touched. */
export function PatchDialog({
  patch,
  open,
  onOpenChange,
  onApply,
}: {
  patch: DraftPatch | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onApply: (patch: DraftPatch) => void
}) {
  const tt = useStudioT()
  const title = patch ? tt(patch.label) : ''
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg' data-testid='studio-patch-dialog'>
        <DialogHeader>
          <DialogTitle>{tt('st.patch.title')}</DialogTitle>
          <DialogDescription>{tt('st.patch.body')}</DialogDescription>
        </DialogHeader>
        {patch ? (
          <div className='grid gap-2 text-xs'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>{tt('st.patch.field')}</span>
              <b>{title}</b>
            </div>
            <div className='grid gap-1'>
              <span className='text-[10px] font-medium text-muted-foreground'>{tt('st.patch.before')}</span>
              <pre dir='auto' className='max-h-24 overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] whitespace-pre-wrap'>
                {patch.before || '—'}
              </pre>
            </div>
            <div className='grid gap-1'>
              <span className='text-[10px] font-medium text-muted-foreground'>{tt('st.patch.after')}</span>
              <pre dir='auto' className='max-h-24 overflow-auto rounded-md border border-primary/40 bg-primary/5 p-2 text-[11px] whitespace-pre-wrap'>
                {patch.after || '—'}
              </pre>
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant='outline' size='sm' onClick={() => onOpenChange(false)}>
            {tt('st.patch.cancel')}
          </Button>
          <Button size='sm' onClick={() => patch && onApply(patch)} data-testid='studio-apply-fix'>
            {tt('st.patch.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A tiny effect that clears the field highlight after a moment, so the ring means "just jumped". */
export function useTransientHighlight(highlight: string | null, clear: () => void, ms = 1800) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const run = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(clear, ms)
  }, [clear, ms])
  useEffect(() => {
    if (!highlight) return
    run()
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [highlight, run])
}
