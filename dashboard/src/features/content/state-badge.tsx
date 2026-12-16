/**
 * The module's five states, rendered as a labelled badge.
 *
 * `confirmed` and `heuristic` are the two the shared `AssessmentBadge` does not carry, and the
 * distinction is the whole point of the section: a heuristic must never look like a fact. Colour
 * is never the only signal — the word is always there.
 */
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import type { MessageKey } from '@/i18n/messages'

const KEY: Record<string, MessageKey> = {
  confirmed: 'state.confirmed',
  heuristic: 'state.heuristic',
  needs_site: 'assessment.needs_site',
  not_applicable: 'assessment.not_applicable',
  unsupported: 'assessment.unsupported',
}

const CLASS: Record<string, string> = {
  confirmed: 'text-status-good border-status-good/40',
  heuristic: 'text-status-warning border-status-warning/40',
  needs_site: 'text-muted-foreground border-border',
  not_applicable: 'text-muted-foreground border-border',
  unsupported: 'text-muted-foreground border-dashed',
}

export function ContentStateBadge({ state, className }: { state: string; className?: string }) {
  const { t } = useI18n()
  const key = KEY[state]
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium',
        CLASS[state] || 'text-muted-foreground border-border',
        className
      )}
      data-state={state}
    >
      {key ? t(key) : state}
    </span>
  )
}
