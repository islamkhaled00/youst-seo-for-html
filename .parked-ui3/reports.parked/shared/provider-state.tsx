/**
 * The typed-state vocabulary as UI: one badge, one notice, one wrapper.
 *
 * The rule this file enforces is the product rule: a card renders provider numbers only inside
 * `values`. Every other branch renders a state, the reason the server gave, and the exact
 * configuration keys that would unblock it. There is no "0" fallback and no dash that could be
 * mistaken for a measurement.
 */
import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Clock, KeyRound, ShieldAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSiteContext } from '@/context/site-provider'
import { ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useCopy, type CopyKey } from './copy'
import { detailOf, missingOf, providerStateOf, retryAfterOf, type Outcome, type ProviderState } from './http'

const STATE_ICON: Record<ProviderState, typeof CheckCircle2> = {
  ok: CheckCircle2,
  needs_credentials: KeyRound,
  rate_limited: Clock,
  unavailable: ShieldAlert,
}

const STATE_CLASS: Record<ProviderState, string> = {
  ok: 'border-status-good/40 text-status-good',
  needs_credentials: 'border-status-warning/50 text-status-warning',
  rate_limited: 'border-status-warning/50 text-status-warning',
  unavailable: 'border-status-bad/40 text-status-bad',
}

const STATE_TITLE_KEY: Record<ProviderState, CopyKey> = {
  ok: 'state.okTitle',
  needs_credentials: 'state.needsCredentialsTitle',
  rate_limited: 'state.rateLimitedTitle',
  unavailable: 'state.unavailableTitle',
}

const KNOWN_MISSING = new Set(['gsc_service_account', 'psi_api_key', 'gsc_property', 'indexnow_key', 'host'])

/**
 * The state token (`ok`, `needs_credentials`, …) is part of the server contract, so it is shown
 * verbatim in a Latin bidi-isolated run next to its translation: the reader can match the badge to
 * the API response without translating anything.
 */
export function StateBadge({ state, className }: { state: ProviderState; className?: string }) {
  const { c } = useCopy()
  const Icon = STATE_ICON[state]
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium',
        STATE_CLASS[state],
        className
      )}
    >
      <Icon className='size-3 shrink-0' aria-hidden='true' />
      <bdi dir='ltr' className='truncate font-mono text-[11px]'>
        {c(('state.' + state) as CopyKey)}
      </bdi>
    </span>
  )
}

/** The `missing` list, verbatim, with the one-line explanation the product documents for it. */
export function MissingKeys({ missing }: { missing: string[] }) {
  const { c } = useCopy()
  if (!missing.length) return null
  return (
    <div className='grid gap-1.5'>
      <p className='text-xs font-medium text-muted-foreground'>{c('state.missingTitle')}</p>
      <ul className='grid gap-1.5'>
        {missing.map((key) => (
          <li key={key} className='grid gap-0.5 rounded-md border bg-muted/40 px-2 py-1.5'>
            <bdi dir='ltr' className='font-mono text-[11px] break-all text-foreground'>
              {key}
            </bdi>
            {KNOWN_MISSING.has(key) ? (
              <span className='text-[11px] leading-relaxed text-muted-foreground'>
                {c(('missing.' + key) as CopyKey)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * The non-ok branch of a provider answer: what the provider refused with, why, and what to
 * configure. `onRetry` reissues the same request — it never simulates success.
 */
export function StateNotice({
  state,
  detail,
  missing = [],
  retryAfterMs = null,
  reason = null,
  onRetry,
}: {
  state: ProviderState
  detail?: string | null
  missing?: string[]
  retryAfterMs?: number | null
  reason?: string | null
  onRetry?: () => void
}) {
  const { c } = useCopy()
  const Icon = STATE_ICON[state]
  const retrySeconds = retryAfterMs != null && retryAfterMs > 0 ? Math.round(retryAfterMs / 1000) : null
  return (
    <div className={cn('grid gap-2.5 rounded-lg border p-3', STATE_CLASS[state])}>
      <div className='flex flex-wrap items-center gap-2'>
        <Icon className='size-4 shrink-0' aria-hidden='true' />
        <span className='text-sm font-medium'>{c(STATE_TITLE_KEY[state])}</span>
        <StateBadge state={state} className='ms-auto' />
      </div>
      {detail ? <p className='text-sm leading-relaxed text-foreground/80'>{detail}</p> : null}
      {reason ? (
        <p className='text-xs text-muted-foreground'>
          {c('state.reason')}:{' '}
          <bdi dir='ltr' className='font-mono'>
            {reason}
          </bdi>
        </p>
      ) : null}
      {retrySeconds != null ? (
        <p className='text-xs text-muted-foreground'>{c('state.retryIn', { seconds: retrySeconds })}</p>
      ) : null}
      <MissingKeys missing={missing} />
      <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('state.withheld')}</p>
      {onRetry ? (
        <div>
          <Button variant='outline' size='sm' onClick={onRetry}>
            {c('common.refresh')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * One request, four honest outcomes: still loading, a real failure (no provider state at all), a
 * typed state that is not ok, or ok — in which case the caller may render numbers.
 */
export function TypedSection<T>({
  outcome,
  loading,
  onRetry,
  children,
}: {
  outcome: Outcome<T> | undefined
  loading: boolean
  onRetry?: () => void
  children: () => ReactNode
}) {
  const { c } = useCopy()
  if (loading && !outcome) return <LoadingPanel rows={2} label={c('common.loading')} />
  if (outcome?.failure) return <ErrorPanel error={outcome.failure} onRetry={onRetry} />
  const state = providerStateOf(outcome)
  if (!state) {
    return (
      <div className='grid gap-2 rounded-lg border border-status-bad/40 p-3'>
        <div className='flex items-center gap-2 text-status-bad'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <span className='text-sm font-medium'>{c('state.unreachable')}</span>
        </div>
        <p className='text-[11px] text-muted-foreground'>{c('state.failed')}</p>
      </div>
    )
  }
  if (state !== 'ok') {
    return (
      <StateNotice
        state={state}
        detail={detailOf(outcome)}
        missing={missingOf(outcome)}
        retryAfterMs={retryAfterOf(outcome)}
        reason={(outcome?.data as { reason?: string } | null)?.reason || null}
        onRetry={onRetry}
      />
    )
  }
  return <>{children()}</>
}

/** The website this screen is scoped to — one control, the same on every section. */
export function SiteScope() {
  const { c } = useCopy()
  const { sites, siteId, site, setSiteId } = useSiteContext()
  if (sites.length <= 1) {
    return (
      <Badge variant='outline' className='max-w-full truncate'>
        {site?.name || c('common.siteScope')}
      </Badge>
    )
  }
  return (
    <Select value={siteId || undefined} onValueChange={setSiteId}>
      <SelectTrigger size='sm' className='max-w-full'>
        <SelectValue placeholder={c('common.siteScope')} />
      </SelectTrigger>
      <SelectContent>
        {sites.map((s) => (
          <SelectItem key={s.id} value={s.id}>
            {s.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A mono endpoint tag — the same shape every existing screen uses to name its data source. */
export function EndpointTag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('font-mono text-[10px] break-all text-muted-foreground', className)}>
      <bdi dir='ltr'>{children}</bdi>
    </p>
  )
}

/** A label/value row that wraps instead of forcing a horizontal scroll at 390px. */
export function Facts({ rows }: { rows: { label: ReactNode; value: ReactNode; ltr?: boolean }[] }) {
  return (
    <dl className='grid gap-1.5 text-sm'>
      {rows.map((row, i) => (
        <div key={i} className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5'>
          <dt className='text-muted-foreground'>{row.label}</dt>
          <dd className={cn('min-w-0 text-end', row.ltr && 'font-mono text-[11px]')}>
            {row.ltr ? <bdi dir='ltr'>{row.value}</bdi> : row.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Segmented control: a real control with real state, sized for a 390px viewport. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T
  onChange: (next: T) => void
  options: { value: T; label: string }[]
  label: string
}) {
  return (
    <div role='group' aria-label={label} className='inline-flex flex-wrap gap-1 rounded-lg border bg-muted/40 p-1'>
      {options.map((option) => {
        const active = option.value === value
        return (
          <Button
            key={option.value}
            type='button'
            size='sm'
            variant={active ? 'secondary' : 'ghost'}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className='h-7 px-2 text-xs'
          >
            {option.label}
          </Button>
        )
      })}
    </div>
  )
}

/** A quiet "this is not exposed" note: used where the product has no endpoint to call. */
export function GapNote({ title, body, missing }: { title: string; body: string; missing?: string }) {
  return (
    <Card className='border-dashed'>
      <CardContent className='grid gap-1.5 py-4'>
        <p className='text-sm font-medium'>{title}</p>
        <p className='text-xs leading-relaxed text-muted-foreground'>{body}</p>
        {missing ? <EndpointTag>{missing}</EndpointTag> : null}
      </CardContent>
    </Card>
  )
}
