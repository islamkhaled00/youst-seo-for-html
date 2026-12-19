import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Filter, Info } from 'lucide-react'
import { useSiteContext } from '@/context/site-provider'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PageHeader, StatCard } from '@/components/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { EmptyPanel } from '@/components/states'
import { useCopy, type CopyKey } from './shared/copy'
import { detailOf, missingOf, okDataOf } from './shared/http'
import { EndpointTag, Facts, GapNote, Segmented, SiteScope, StateBadge, TypedSection } from './shared/provider-state'
import { useOpportunities, type Opportunity } from './shared/queries'

/** One label per builder the product implements; an unknown type falls back to a neutral name. */
const TYPE_KEYS: Record<string, CopyKey> = {
  low_ctr_high_impressions: 'rep.type.low_ctr_high_impressions',
  striking_distance: 'rep.type.striking_distance',
  no_clicks_with_impressions: 'rep.type.no_clicks_with_impressions',
  missing_title: 'rep.type.missing_title',
  missing_description: 'rep.type.missing_description',
  noindex_with_impressions: 'rep.type.noindex_with_impressions',
  query_cannibalisation: 'rep.type.query_cannibalisation',
}

const SEVERITY_KEYS: Record<string, CopyKey> = {
  high: 'rep.severity.high',
  medium: 'rep.severity.medium',
  low: 'rep.severity.low',
}

const SEVERITY_CLASS: Record<string, string> = {
  high: 'border-status-bad/40 text-status-bad',
  medium: 'border-status-warning/50 text-status-warning',
  low: 'border-border text-muted-foreground',
}

const SKIPPED_KEYS: Record<string, CopyKey> = {
  incomplete_row: 'rep.skippedReason.incomplete_row',
  no_stored_record: 'rep.skippedReason.no_stored_record',
}

const percent = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '—' : (value * 100).toFixed(1) + '%'

const decimal = (value: number | null) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(1)

/**
 * Reports — the opportunity builders, rendered from what the API actually returned.
 *
 * Every card is one of four typed states. `evidence` is printed inside the ok branch only, so a
 * missing credential can never be read as "0 impressions"; a null in a real row stays an em dash
 * rather than becoming a zero.
 */
export function ReportsFeature() {
  const { c, lang } = useCopy()
  const { siteId, isLoading: sitesLoading, failure: sitesFailure } = useSiteContext()
  const [dimension, setDimension] = useState<'query' | 'page' | 'querypage'>('query')
  const [filter, setFilter] = useState<string>('all')

  const report = useOpportunities(siteId, dimension)
  // Opportunities exist only inside an ok answer; every other reading is a state, not an empty list.
  const payload = okDataOf(report.data)
  const rows = payload?.opportunities ?? []
  const types = [...new Set(rows.map((r) => r.type))]
  const shown = filter === 'all' ? rows : rows.filter((r) => r.type === filter)
  const skipped = payload?.skipped ?? []
  const thresholds = payload?.thresholds ?? {}

  /** A dynamically composed key falls back to a translated neutral name, never to a raw token. */
  const typeLabel = (type: string) => (TYPE_KEYS[type] ? c(TYPE_KEYS[type]) : c('rep.type.other'))
  const reasonLabel = (reason: string) =>
    SKIPPED_KEYS[reason] ? c(SKIPPED_KEYS[reason]) : c('rep.skippedReason.other')

  const header = (
    <PageHeader
      title={c('rep.title')}
      description={c('rep.subtitle')}
      actions={<EndpointTag>GET /api/v1/integrations/opportunities</EndpointTag>}
    />
  )

  if (sitesFailure) {
    return (
      <div className='grid gap-5'>
        {header}
        <EmptyPanel title={c('common.noSite')} body={sitesFailure.code + ' — ' + sitesFailure.message} />
      </div>
    )
  }

  return (
    <div className='grid gap-5'>
      {header}

      <div className='flex flex-wrap items-center gap-2'>
        <SiteScope />
        <Segmented
          label={c('rep.dimension')}
          value={dimension}
          onChange={(next) => {
            setDimension(next)
            setFilter('all')
          }}
          options={[
            { value: 'query', label: c('rep.dimensionQuery') },
            { value: 'page', label: c('rep.dimensionPage') },
            { value: 'querypage', label: lang === 'ar' ? 'الاستعلامات × الصفحات' : 'Queries × pages' },
          ]}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{c('rep.gscTitle')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          {!siteId && !sitesLoading ? (
            <p className='text-sm text-muted-foreground'>{c('common.noSite')}</p>
          ) : (
            <>
              <TypedSection
                outcome={report.data}
                loading={report.isLoading}
                onRetry={() => void report.refetch()}
              >
                {(data) => {
                  return (
                    <div className='grid gap-3'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <StateBadge state='ok' />
                        {data.range ? (
                          <span className='text-xs text-muted-foreground'>
                            {c('rep.range')}:{' '}
                            <bdi dir='ltr'>
                              {data.range.startDate} → {data.range.endDate}
                            </bdi>
                          </span>
                        ) : null}
                      </div>
                      <div className='grid gap-3 sm:grid-cols-3'>
                        <StatCard
                          label={c('rep.total')}
                          value={formatNumber(data.summary?.total ?? data.opportunities.length, lang)}
                        />
                        <StatCard
                          label={c('rep.checked')}
                          value={formatNumber(data.checked, lang)}
                          hint={c('common.rows')}
                        />
                        <StatCard
                          label={c('rep.severity.high')}
                          value={formatNumber(data.summary?.bySeverity?.high ?? null, lang)}
                          hint={c('rep.checked')}
                        />
                      </div>
                    </div>
                  )
                }}
              </TypedSection>
              {!payload ? (
                <p className='text-xs leading-relaxed text-muted-foreground'>{c('rep.gscBody')}</p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      {payload ? (
        <>
          {types.length > 0 ? (
            <div className='flex flex-wrap items-center gap-2'>
              <span className='inline-flex items-center gap-1 text-xs text-muted-foreground'>
                <Filter className='size-3' aria-hidden='true' />
                {c('rep.filter')}
              </span>
              <Segmented
                label={c('rep.filter')}
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: c('rep.filterAll') },
                  ...types.map((t) => ({ value: t, label: typeLabel(t) })),
                ]}
              />
            </div>
          ) : null}

          {rows.length === 0 ? (
            <EmptyPanel title={c('rep.none')} body={c('rep.noneBody')} />
          ) : (
            <ul className='grid gap-3 lg:grid-cols-2'>
              {shown.map((opportunity) => (
                <li key={opportunity.id}>
                  <OpportunityCard opportunity={opportunity} typeLabel={typeLabel(opportunity.type)} />
                </li>
              ))}
            </ul>
          )}

          {skipped.length > 0 ? (
            <Card>
              <CardContent className='grid gap-2 py-4'>
                <p className='text-sm font-medium'>{c('rep.skipped', { count: skipped.length })}</p>
                <ul className='grid gap-1 text-xs text-muted-foreground'>
                  {groupReasons(skipped).map(([reason, count]) => (
                    <li key={reason} className='flex items-baseline justify-between gap-2'>
                      <span>{reasonLabel(reason)}</span>
                      <bdi dir='ltr' className='font-mono tabular-nums'>
                        {count}
                      </bdi>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}

          {Object.keys(thresholds).length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className='text-sm'>{c('rep.thresholds')}</CardTitle>
              </CardHeader>
              <CardContent className='grid gap-2'>
                <Facts
                  rows={Object.entries(thresholds).map(([name, value]) => ({
                    label: (
                      <bdi dir='ltr' className='font-mono text-[11px]'>
                        {name}
                      </bdi>
                    ),
                    value: (
                      <span className='tabular-nums'>
                        {name.toLowerCase().includes('ctr') ? percent(value) : formatNumber(value, lang)}
                      </span>
                    ),
                    ltr: true,
                  }))}
                />
                <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('rep.thresholdsNote')}</p>
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : null}

      <GapNote title={c('rep.gapTitle')} body={c('rep.gapBody')} missing={c('rep.gapEndpoint')} />

      <Card>
        <CardContent className='flex items-start gap-2 py-4 text-xs text-muted-foreground'>
          <Info className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
          <div className='grid gap-1'>
            <p>{c('rep.joinNote')}</p>
            {missingOf(report.data).length ? (
              <p className='font-mono text-[11px]'>
                <bdi dir='ltr'>{missingOf(report.data).join(', ')}</bdi>
              </p>
            ) : null}
            {detailOf(report.data) ? (
              <p className='text-[11px]'>
                <bdi dir='ltr'>{detailOf(report.data)}</bdi>
              </p>
            ) : null}
            <Link
              to='/google'
              className='inline-flex w-fit items-center gap-1 text-foreground underline underline-offset-4'
            >
              {c('goog.title')}
              <ArrowUpRight className='size-3' aria-hidden='true' />
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function OpportunityCard({ opportunity, typeLabel }: { opportunity: Opportunity; typeLabel: string }) {
  const { c, lang } = useCopy()
  const target = opportunity.query || opportunity.url
  return (
    <Card className='h-full'>
      <CardHeader className='pb-0'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Badge variant='outline' className='max-w-full truncate'>
            {typeLabel}
          </Badge>
          <Badge variant='outline' className={cn('border', SEVERITY_CLASS[opportunity.severity] || '')}>
            {SEVERITY_KEYS[opportunity.severity] ? c(SEVERITY_KEYS[opportunity.severity]) : opportunity.severity}
          </Badge>
          <Badge variant='secondary' className='ms-auto'>
            {opportunity.state === 'confirmed' ? c('rep.judgement.confirmed') : c('rep.judgement.heuristic')}
          </Badge>
        </div>
        <CardTitle className='mt-2 text-sm leading-snug'>{opportunity.title}</CardTitle>
        {target ? (
          <p className='truncate text-xs text-muted-foreground'>
            <bdi dir='ltr'>{target}</bdi>
          </p>
        ) : null}
      </CardHeader>
      <CardContent className='grid gap-2.5 pt-3'>
        <div>
          <p className='mb-1 text-[11px] font-medium text-muted-foreground'>{c('rep.evidence')}</p>
          <div className='grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4'>
            <Metric label={c('rep.clicks')} value={formatNumber(opportunity.evidence.clicks, lang)} />
            <Metric label={c('rep.impressions')} value={formatNumber(opportunity.evidence.impressions, lang)} />
            <Metric label={c('rep.ctr')} value={percent(opportunity.evidence.ctr)} />
            <Metric label={c('rep.position')} value={decimal(opportunity.evidence.position)} />
          </div>
        </div>
        <p className='text-xs leading-relaxed'>
          <span className='font-medium'>{c('rep.recommendation')}: </span>
          {opportunity.recommendation}
        </p>
        <p className='text-[11px] leading-relaxed text-muted-foreground'>
          <span className='font-medium'>{c('rep.limitation')}: </span>
          {opportunity.limitation}
        </p>
      </CardContent>
    </Card>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className='grid gap-0.5'>
      <span className='text-[11px] text-muted-foreground'>{label}</span>
      <span className='font-medium tabular-nums'>{value}</span>
    </div>
  )
}

function groupReasons(skipped: { reason: string }[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const row of skipped) counts.set(row.reason, (counts.get(row.reason) || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])
}
