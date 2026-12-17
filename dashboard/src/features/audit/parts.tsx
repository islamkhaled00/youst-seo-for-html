/**
 * Small presentation pieces shared by the audit table: the class chip, the indexability chip,
 * the summary card and a sortable column header.
 *
 * Colours follow the product's status tokens only (`--status-good|warning|bad`); a class chip is
 * never a decorative accent, so a reader can trust that green means "the product's own good band".
 */
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  CircleAlert,
  CircleDashed,
  CircleSlash,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatNumber } from '@/lib/format'
import { useI18n } from '@/i18n'
import { Badge } from '@/components/ui/badge'
import type { AuditClassId, Indexability } from './classify'
import { useAuditT } from './messages'

const classIcon: Record<AuditClassId, LucideIcon> = {
  critical: ShieldAlert,
  seo: CircleAlert,
  improve: TrendingUp,
  optimized: Sparkles,
  unanalysed: CircleDashed,
  unavailable: CircleSlash,
}

const classTone: Record<AuditClassId, string> = {
  critical: 'border-status-bad/50 text-status-bad',
  seo: 'border-status-bad/35 text-status-bad',
  improve: 'border-status-warning/50 text-status-warning',
  optimized: 'border-status-good/50 text-status-good',
  unanalysed: 'border-border text-muted-foreground',
  unavailable: 'border-border text-muted-foreground',
}

export function ClassBadge({ cls, className }: { cls: AuditClassId; className?: string }) {
  const t = useAuditT()
  const Icon = classIcon[cls]
  return (
    <Badge variant='outline' className={cn('gap-1 text-[11px]', classTone[cls], className)} data-class={cls}>
      <Icon className='size-3' aria-hidden='true' />
      {t(('audit.class.' + cls) as 'audit.class.critical')}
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
    <Badge variant='outline' className={cn('text-[11px]', indexTone[value])} data-index={value}>
      <bdi dir='ltr'>{t(('audit.index.' + value) as 'audit.index.noindex')}</bdi>
    </Badge>
  )
}

/** A class count that filters the table when clicked. The active class is pressed, not coloured twice. */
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

