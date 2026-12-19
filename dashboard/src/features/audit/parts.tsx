/**
 * Small presentation pieces shared by the audit table: the analysis chip, the indexing chip, the
 * technical counter, the summary card and a sortable column header.
 *
 * Three axes, three chips. The content-analysis chip never encodes the indexing directive, and the
 * indexing chip never encodes a defect — that separation is the point of the screen, so it is
 * visible in the primitives too (`data-analysis`, `data-index`).
 *
 * Colours follow the product's status tokens only (`--status-good|warning|bad`); a chip is never a
 * decorative accent, so a reader can trust that green means "the product's own good band".
 */
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  CircleAlert,
  CircleDashed,
  CircleSlash,
  Sparkles,
  TrendingUp,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatNumber } from '@/lib/format'
import { useI18n } from '@/i18n'
import { Badge } from '@/components/ui/badge'
import type { AnalysisState, Band, Indexability } from './classify'
import { useAuditT } from './messages'

/** What the analysis cell shows: the two absent states, or the band of a number that exists. */
export type AnalysisChip = Exclude<AnalysisState, 'scored'> | Band

const analysisIcon: Record<AnalysisChip, LucideIcon> = {
  unanalysed: CircleDashed,
  unscored: CircleSlash,
  bad: CircleAlert,
  ok: TrendingUp,
  good: Sparkles,
}

const analysisTone: Record<AnalysisChip, string> = {
  unanalysed: 'border-border text-muted-foreground',
  unscored: 'border-status-warning/50 text-status-warning',
  bad: 'border-status-bad/50 text-status-bad',
  ok: 'border-status-warning/50 text-status-warning',
  good: 'border-status-good/50 text-status-good',
}

export function AnalysisBadge({ value, className }: { value: AnalysisChip; className?: string }) {
  const t = useAuditT()
  const Icon = analysisIcon[value]
  return (
    <Badge
      variant='outline'
      className={cn('gap-1 text-[11px]', analysisTone[value], className)}
      data-analysis={value}
      data-testid='audit-analysis-badge'
    >
      <Icon className='size-3' aria-hidden='true' />
      {t(('audit.analysis.' + value) as 'audit.analysis.unanalysed')}
    </Badge>
  )
}

const indexTone: Record<Indexability, string> = {
  noindex: 'border-status-bad/50 text-status-bad',
  unstated: 'border-border text-muted-foreground',
  indexable: 'border-status-good/40 text-status-good',
}

export function IndexBadge({ value }: { value: Indexability }) {
  const t = useAuditT()
  return (
    <Badge
      variant='outline'
      className={cn('text-[11px]', indexTone[value])}
      data-index={value}
      data-testid='audit-index-badge'
    >
      <bdi dir='ltr'>{t(('audit.index.' + value) as 'audit.index.noindex')}</bdi>
    </Badge>
  )
}

/** The structural-defect counter, with its own icon so it is never read as the indexing chip. */
export function TechnicalChip({ count, className }: { count: number; className?: string }) {
  const t = useAuditT()
  const { lang } = useI18n()
  if (count === 0) {
    return (
      <span className={cn('text-[11px] text-muted-foreground', className)} data-testid='audit-technical-clean'>
        {t('audit.tech.none')}
      </span>
    )
  }
  return (
    <Badge
      variant='outline'
      className={cn('gap-1 border-status-bad/50 text-[11px] text-status-bad', className)}
      data-testid='audit-technical-count'
      data-count={count}
    >
      <Wrench className='size-3' aria-hidden='true' />
      {formatNumber(count, lang)} {t('audit.tech.count')}
    </Badge>
  )
}

/** A count that filters the table when clicked. The active card is pressed, not coloured twice. */
export function SummaryCard({
  label,
  value,
  hint,
  active,
  tone,
  onClick,
  testId,
}: {
  label: string
  value: number
  hint?: string
  active: boolean
  tone?: string
  onClick?: () => void
  testId?: string
}) {
  const { lang } = useI18n()
  const body = (
    <>
      <p className='text-[11px] font-medium text-muted-foreground'>{label}</p>
      <p className={cn('mt-0.5 text-2xl font-semibold tabular-nums', tone)}>{formatNumber(value, lang)}</p>
      {hint ? <p className='mt-0.5 text-[11px] text-muted-foreground'>{hint}</p> : null}
    </>
  )
  const className = cn(
    'rounded-xl border bg-card p-3 text-start shadow-xs transition-colors',
    onClick && 'hover:border-primary/50 focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none',
    active ? 'border-primary/60 ring-primary/30 ring-[3px]' : 'border-border'
  )
  if (!onClick) {
    return (
      <div className={className} data-testid={testId}>
        {body}
      </div>
    )
  }
  return (
    <button type='button' className={className} onClick={onClick} aria-pressed={active} data-testid={testId}>
      {body}
    </button>
  )
}

export type SortableHeaderProps = {
  label: string
  column: string
  sortKey: string
  sort: string
  dir: 'asc' | 'desc'
  onSort: (key: string) => void
  className?: string
}

/** A column header that is a button: the current column carries `aria-sort`, not just a colour. */
export function SortableHeader({ label, column, sortKey, sort, dir, onSort, className }: SortableHeaderProps) {
  const t = useAuditT()
  const active = sort === sortKey
  const Icon = !active ? ChevronsUpDown : dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th
      scope='col'
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2 text-start text-xs font-medium', className)}
    >
      <button
        type='button'
        onClick={() => onSort(sortKey)}
        className={cn(
          'inline-flex items-center gap-1 rounded-sm text-start hover:text-foreground focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none',
          active ? 'text-foreground' : 'text-muted-foreground'
        )}
        aria-label={t('audit.sort.label', {
          column,
          direction: dir === 'asc' ? t('audit.sort.asc') : t('audit.sort.desc'),
        })}
        data-testid={'audit-sort-' + sortKey}
      >
        {label}
        <Icon className='size-3' aria-hidden='true' />
      </button>
    </th>
  )
}

/** The axis heading the findings panel uses, so a reader always knows which axis a row belongs to. */
export function AxisHeading({
  label,
  note,
  tone,
  testId,
}: {
  label: string
  note?: string
  tone?: string
  testId?: string
}) {
  return (
    <div className='grid gap-0.5' data-testid={testId}>
      <p className={cn('text-xs font-semibold', tone)}>{label}</p>
      {note ? <p className='text-[11px] text-muted-foreground'>{note}</p> : null}
    </div>
  )
}
