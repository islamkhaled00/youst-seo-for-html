import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import type { MessageKey } from '@/i18n/messages'
import type { SiteStatus } from '@/lib/types'

const SITE_STATUS_KEY: Record<SiteStatus, MessageKey> = {
  ok: 'status.ok',
  partial: 'status.partial',
  stale: 'status.stale',
  empty: 'status.empty',
}

const SITE_STATUS_CLASS: Record<SiteStatus, string> = {
  ok: 'text-status-good',
  partial: 'text-status-warning',
  stale: 'text-status-warning',
  empty: 'text-muted-foreground',
}

/** Status is always carried by a word as well as a colour. */
export function SiteStatusBadge({ status, className }: { status: SiteStatus; className?: string }) {
  const { t } = useI18n()
  const key = SITE_STATUS_KEY[status] || 'status.unknown'
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 text-sm font-medium', SITE_STATUS_CLASS[status] || 'text-muted-foreground', className)}
    >
      <span className='size-2 rounded-full bg-current' aria-hidden='true' />
      {t(key)}
    </span>
  )
}

export type AssessmentRating = 'good' | 'ok' | 'bad' | 'not_applicable' | 'needs_site' | 'unsupported' | string

const RATING_KEY: Record<string, MessageKey> = {
  good: 'assessment.good',
  ok: 'assessment.ok',
  bad: 'assessment.bad',
  not_applicable: 'assessment.not_applicable',
  needs_site: 'assessment.needs_site',
  unsupported: 'assessment.unsupported',
}

const RATING_CLASS: Record<string, string> = {
  good: 'text-status-good border-status-good/40',
  ok: 'text-status-warning border-status-warning/40',
  bad: 'text-status-bad border-status-bad/40',
  not_applicable: 'text-muted-foreground border-border',
  needs_site: 'text-muted-foreground border-border',
  unsupported: 'text-muted-foreground border-border',
}

/** Assessment labels are translated — `good`/`ok`/`bad` never reach the screen raw. */
export function AssessmentBadge({ rating, className }: { rating: AssessmentRating; className?: string }) {
  const { t } = useI18n()
  const key = RATING_KEY[rating]
  const label = key ? t(key) : rating
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        RATING_CLASS[rating] || 'text-muted-foreground border-border',
        className
      )}
    >
      {label}
    </span>
  )
}
