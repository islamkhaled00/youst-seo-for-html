import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Database, ExternalLink, Search } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import type { MessageKey } from '@/i18n/messages'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatDateTime, formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { fetchTechnical, type TechnicalRow } from './api'
import { useTechT } from './messages'

/**
 * Technical SEO — one row per STORED page from GET /api/v1/websites/:id/technical.
 *
 * The screen renders what the record carries and says so when a field is absent. It never derives
 * a check the product does not run: the assessment ids and ratings come from the stored analysis,
 * the JSON-LD verdict from the engine's validator (via the endpoint), and a field the record does
 * not hold is displayed as "not in the record", not as a passing check.
 */
export function TechnicalFeature() {
  const { lang, t } = useI18n()
  const tt = useTechT()
  const { siteId, site } = useSiteContext()
  const query = useQuery({
    queryKey: ['technical', siteId || 'none'],
    queryFn: () => fetchTechnical(siteId as string),
    enabled: !!siteId,
    retry: (count, error) => {
      const status = (error as { response?: { status?: number } })?.response?.status
      if (status === 401 || status === 403 || status === 404) return false
      return count < 2
    },
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })

  const [text, setText] = useState('')
  const [jsonLd, setJsonLd] = useState<'any' | 'stored' | 'none' | 'issues'>('any')
  const [canonical, setCanonical] = useState<'any' | 'set' | 'unset'>('any')
  const [open, setOpen] = useState<string[]>([])

  const rows = useMemo(() => query.data?.rows ?? [], [query.data])
  const filtered = useMemo(() => {
    const needle = text.trim().toLowerCase()
    return rows.filter((row) => {
      if (jsonLd === 'stored' && !row.jsonLd.stored) return false
      if (jsonLd === 'none' && row.jsonLd.stored) return false
      if (jsonLd === 'issues' && !(row.jsonLd.stored && !row.jsonLd.valid)) return false
      if (canonical === 'set' && !row.canonical.value) return false
      if (canonical === 'unset' && row.canonical.value) return false
      if (!needle) return true
      return [row.title.value || '', row.url || '', row.id].join(' ').toLowerCase().includes(needle)
    })
  }, [rows, text, jsonLd, canonical])

  const summary = query.data?.summary

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={tt('tech.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {tt('tech.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{tt('tech.endpoint')}</bdi>
            </span>
          </span>
        }
      />

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={tt('tech.sitesNone')} />
      ) : query.error ? (
        <ErrorPanel error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <LoadingPanel rows={6} />
      ) : (
        <>
          <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6'>
            <StatCard label={tt('tech.pages')} value={formatNumber(summary?.pages ?? 0, lang)} hint={site?.name} />
            <StatCard
              label={tt('tech.withCanonical')}
              value={formatNumber(summary?.withCanonical ?? 0, lang)}
              hint={tt('tech.filtered', {
                n: formatNumber(summary?.withCanonical ?? 0, lang),
                total: formatNumber(summary?.pages ?? 0, lang),
              })}
            />
            <StatCard label={tt('tech.withRobots')} value={formatNumber(summary?.withRobots ?? 0, lang)} />
            <StatCard label={tt('tech.withHreflang')} value={formatNumber(summary?.withHreflang ?? 0, lang)} />
            <StatCard
              label={tt('tech.withJsonLd')}
              value={formatNumber(summary?.withJsonLd ?? 0, lang)}
              hint={
                summary && summary.jsonLdWithIssues > 0
                  ? tt('tech.jsonLdIssues') + ': ' + formatNumber(summary.jsonLdWithIssues, lang)
                  : undefined
              }
            />
            <StatCard
              label={tt('tech.analysed')}
              value={formatNumber(summary?.analysed ?? 0, lang)}
              hint={summary && summary.stale > 0 ? tt('tech.stale') + ': ' + formatNumber(summary.stale, lang) : undefined}
            />
          </div>

          {rows.length === 0 ? (
            <EmptyPanel title={tt('tech.empty')} body={tt('tech.emptyBody')} />
          ) : (
            <section className='overflow-hidden rounded-xl border bg-card'>
              <div className='flex flex-col gap-2 border-b p-3 sm:flex-row sm:flex-wrap sm:items-center'>
                <div className='relative min-w-0 flex-1 sm:max-w-xs'>
                  <Search
                    className='absolute inset-s-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
                    aria-hidden='true'
                  />
                  <Input
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={tt('tech.search')}
                    className='h-9 ps-8'
                    aria-label={tt('tech.search')}
                    data-testid='technical-filter'
                  />
                </div>
                <Select value={jsonLd} onValueChange={(v) => setJsonLd(v as typeof jsonLd)}>
                  <SelectTrigger size='sm' aria-label={tt('tech.filterJsonLd')} data-testid='technical-filter-jsonld'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='any'>{tt('tech.filterJsonLd')}: {tt('tech.any')}</SelectItem>
                    <SelectItem value='stored'>{tt('tech.jsonLdStored')}</SelectItem>
                    <SelectItem value='none'>{tt('tech.jsonLdNone')}</SelectItem>
                    <SelectItem value='issues'>{tt('tech.jsonLdIssues')}</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={canonical} onValueChange={(v) => setCanonical(v as typeof canonical)}>
                  <SelectTrigger size='sm' aria-label={tt('tech.filterCanonical')} data-testid='technical-filter-canonical'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='any'>{tt('tech.filterCanonical')}: {tt('tech.any')}</SelectItem>
                    <SelectItem value='set'>{tt('tech.canonicalSet')}</SelectItem>
                    <SelectItem value='unset'>{tt('tech.canonicalUnset')}</SelectItem>
                  </SelectContent>
                </Select>
                <span className='text-xs text-muted-foreground'>
                  {tt('tech.filtered', {
                    n: formatNumber(filtered.length, lang),
                    total: formatNumber(rows.length, lang),
                  })}
                </span>
              </div>

              {filtered.length === 0 ? (
                <div className='p-3'>
                  <EmptyPanel title={tt('tech.noMatch')} body={tt('tech.noMatchBody')} />
                </div>
              ) : (
                <div className='overflow-x-auto'>
                  <table className='w-full min-w-[900px] text-sm'>
                    <thead className='bg-muted/40 text-xs text-muted-foreground'>
                      <tr>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.page')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.score')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.titleLen')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.metaLen')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.canonical')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.robots')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.hreflang')}</th>
                        <th className='px-3 py-2 text-start font-medium'>{tt('tech.jsonLd')}</th>
                        <th className='px-3 py-2 text-end font-medium'>
                          <span className='sr-only'>{tt('tech.details')}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((row) => {
                        const expanded = open.includes(row.id)
                        return (
                          <TechnicalTableRow
                            key={row.id}
                            row={row}
                            siteId={siteId}
                            expanded={expanded}
                            onToggle={() =>
                              setOpen((ids) => (ids.includes(row.id) ? ids.filter((x) => x !== row.id) : [...ids, row.id]))
                            }
                          />
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <footer className='grid gap-1 border-t px-4 py-3 text-[11px] text-muted-foreground'>
                <p>
                  {tt('tech.endpoint')}
                  {query.data?.hasMore ? ' · ' + t('pages.endpointNote') : ''}
                </p>
                {query.data?.limitations?.length ? (
                  <details className='mt-1'>
                    <summary className='cursor-pointer text-xs font-medium'>{tt('tech.limitations')}</summary>
                    <ul className='mt-1 grid list-disc gap-1 ps-4'>
                      {query.data.limitations.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </footer>
            </section>
          )}
        </>
      )}
    </div>
  )
}

/** Score colour follows the product's own thresholds (server/api-v1.mjs `scoreRating`). */
function scoreTone(score: number | null): string {
  if (score == null) return 'text-muted-foreground'
  if (score >= 71) return 'text-status-good'
  if (score >= 41) return 'text-status-warning'
  return 'text-status-bad'
}

function TechnicalTableRow({
  row,
  siteId,
  expanded,
  onToggle,
}: {
  row: TechnicalRow
  siteId: string | null
  expanded: boolean
  onToggle: () => void
}) {
  const { lang, t } = useI18n()
  const tt = useTechT()
  const seo = row.analysis?.scores.seo ?? null
  const assessments = [...(row.analysis?.seo ?? []), ...(row.analysis?.readability ?? [])]

  return (
    <>
      <tr className='border-t align-top'>
        <td className='max-w-72 px-3 py-2'>
          <Link
            to='/pages/$pageId'
            params={{ pageId: row.id }}
            search={{ site: siteId || undefined }}
            className='block truncate font-medium hover:underline'
          >
            {row.title.value || row.id}
          </Link>
          <span className='block truncate text-[11px] text-muted-foreground'>
            <bdi dir='ltr'>{pathOf(row.url) || '—'}</bdi>
          </span>
          {row.stale ? (
            <Badge variant='outline' className='mt-1 text-[10px] text-status-warning'>
              {tt('tech.stale')}
            </Badge>
          ) : null}
        </td>
        <td className='px-3 py-2 tabular-nums'>
          {seo == null ? (
            <span className='text-xs text-muted-foreground'>{tt('tech.noAnalysis')}</span>
          ) : (
            <span className={scoreTone(seo)}>{formatNumber(seo, lang)}</span>
          )}
          <span className='block text-[11px] text-muted-foreground tabular-nums'>
            {row.analysis?.scores.readability == null
              ? '—'
              : t('common.readability') + ' ' + formatNumber(row.analysis.scores.readability, lang)}
          </span>
        </td>
        <td className='px-3 py-2 tabular-nums'>
          {formatNumber(row.title.length, lang)}
          {row.title.value ? null : (
            <span className='block text-[11px] text-muted-foreground'>{tt('tech.notSet')}</span>
          )}
        </td>
        <td className='px-3 py-2 tabular-nums'>
          {formatNumber(row.description.length, lang)}
          {row.description.value ? null : (
            <span className='block text-[11px] text-muted-foreground'>{tt('tech.notSet')}</span>
          )}
        </td>
        <td className='max-w-56 px-3 py-2'>
          {row.canonical.value ? (
            <span className='block truncate text-[11px]' title={row.canonical.value}>
              <bdi dir='ltr'>{pathOf(row.canonical.value) || row.canonical.value}</bdi>
            </span>
          ) : (
            <span className='text-[11px] text-muted-foreground'>{tt('tech.notSet')}</span>
          )}
          <Badge variant='outline' className='mt-1 text-[10px] text-muted-foreground'>
            {row.canonical.state}
          </Badge>
        </td>
        <td className='px-3 py-2'>
          {row.robots.value ? (
            <span className='font-mono text-[11px]'>
              <bdi dir='ltr'>{String(row.robots.value)}</bdi>
            </span>
          ) : (
            <span className='text-[11px] text-muted-foreground'>{tt('tech.notSet')}</span>
          )}
          {row.robots.noindex ? (
            <Badge variant='outline' className='mt-1 block w-fit text-[10px] text-status-warning'>
              noindex
            </Badge>
          ) : null}
        </td>
        <td className='px-3 py-2 tabular-nums'>
          {row.hreflang.count === 0 ? (
            <span className='text-[11px] text-muted-foreground'>{tt('tech.none')}</span>
          ) : (
            <>
              {formatNumber(row.hreflang.count, lang)}
              <span className='block text-[10px] text-muted-foreground'>{row.hreflang.state}</span>
            </>
          )}
        </td>
        <td className='px-3 py-2'>
          {row.jsonLd.stored ? (
            <span className='flex flex-wrap gap-1'>
              {row.jsonLd.types.slice(0, 3).map((type) => (
                <Badge key={type} variant='outline' className='text-[10px]'>
                  <bdi dir='ltr'>{type}</bdi>
                </Badge>
              ))}
              {row.jsonLd.types.length > 3 ? (
                <Badge variant='outline' className='text-[10px]'>
                  +{row.jsonLd.types.length - 3}
                </Badge>
              ) : null}
            </span>
          ) : (
            <span className='text-[11px] text-muted-foreground'>{tt('tech.jsonLdNone')}</span>
          )}
        </td>
        <td className='px-3 py-2 text-end'>
          <Button
            variant='ghost'
            size='sm'
            onClick={onToggle}
            aria-expanded={expanded}
            data-testid='technical-row-details'
          >
            {expanded ? tt('tech.hide') : tt('tech.details')}
            <ChevronDown className={expanded ? 'size-3 rotate-180' : 'size-3'} />
          </Button>
        </td>
      </tr>
      {expanded ? (
        <tr className='border-t bg-muted/20'>
          <td colSpan={9} className='px-3 py-3'>
            <div className='grid gap-4 lg:grid-cols-2'>
              <div className='grid gap-2'>
                <p className='text-xs font-medium'>
                  {tt('tech.assessments', { n: formatNumber(assessments.length, lang) })}
                </p>
                <p className='text-[11px] text-muted-foreground'>{tt('tech.assessmentsNote')}</p>
                {assessments.length === 0 ? (
                  <p className='text-xs text-muted-foreground'>{tt('tech.noAnalysis')}</p>
                ) : (
                  <ul className='grid gap-1 text-[11px]'>
                    {assessments.map((check) => (
                      <li
                        key={check.id + check.state}
                        className='flex flex-wrap items-center gap-2 border-b border-border/40 pb-1 last:border-0'
                      >
                        <bdi dir='ltr' className='font-mono'>
                          {check.id}
                        </bdi>
                        <Badge variant='outline' className='text-[10px]'>
                          {check.rating ? t(('assessment.' + check.rating) as MessageKey) : (check.state || '—')}
                        </Badge>
                        <span className='tabular-nums text-muted-foreground'>
                          {check.score == null ? '—' : formatNumber(check.score, lang)}
                        </span>
                        {check.text ? (
                          <span className='w-full text-muted-foreground sm:w-auto sm:flex-1'>{check.text}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className='grid gap-3 text-[11px]'>
                <div className='grid gap-1'>
                  <p className='text-xs font-medium'>{tt('tech.analysisMeta')}</p>
                  <p className='text-muted-foreground'>
                    {tt('tech.engine')}: <bdi dir='ltr'>{row.analysis?.engine || '—'}</bdi> ·{' '}
                    {tt('tech.language')}: <bdi dir='ltr'>{row.analysis?.language || '—'}</bdi> ·{' '}
                    {tt('tech.analysedAt')}: {formatDateTime(row.analyzedAt, lang)}
                  </p>
                  {row.analysis?.scoring?.seo ? (
                    <p className='text-muted-foreground'>
                      {tt('tech.counted')}:{' '}
                      <bdi dir='ltr'>{(row.analysis.scoring.seo.counted || []).join(', ') || '—'}</bdi>
                      <br />
                      {tt('tech.excluded')}:{' '}
                      <bdi dir='ltr'>{(row.analysis.scoring.seo.excluded || []).join(', ') || '—'}</bdi>
                    </p>
                  ) : null}
                </div>
                <div className='grid gap-1'>
                  <p className='text-xs font-medium'>{tt('tech.hreflangFindings')}</p>
                  {row.hreflang.findings.length === 0 ? (
                    <p className='text-muted-foreground'>{tt('tech.noIssues')}</p>
                  ) : (
                    <ul className='grid list-disc gap-1 ps-4 text-muted-foreground'>
                      {row.hreflang.findings.map((f) => (
                        <li key={f.id}>
                          <bdi dir='ltr' className='font-mono'>
                            {f.id}
                          </bdi>{' '}
                          <span className='text-[10px]'>({f.state})</span>: {f.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className='grid gap-1'>
                  <p className='text-xs font-medium'>{tt('tech.jsonLdFindings')}</p>
                  {!row.jsonLd.stored ? (
                    <p className='text-muted-foreground'>{tt('tech.jsonLdNone')}</p>
                  ) : row.jsonLd.issues.length === 0 ? (
                    <p className='text-muted-foreground'>{tt('tech.noIssues')}</p>
                  ) : (
                    <ul className='grid list-disc gap-1 ps-4 text-muted-foreground'>
                      {row.jsonLd.issues.map((issue, index) => (
                        <li key={issue.type + index}>
                          <bdi dir='ltr'>{issue.type}</bdi>: {issue.fatal ? tt('schema.parseIssue') : issue.missing.join(', ')}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className='flex flex-wrap items-center gap-2'>
                  <Button variant='outline' size='sm' asChild>
                    <Link to='/pages/$pageId' params={{ pageId: row.id }} search={{ site: siteId || undefined }}>
                      {tt('tech.openPage')}
                      <ExternalLink className='size-3' />
                    </Link>
                  </Button>
                  <span className='text-[10px] text-muted-foreground'>
                    <bdi dir='ltr'>{row.id}</bdi>
                  </span>
                </div>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}
