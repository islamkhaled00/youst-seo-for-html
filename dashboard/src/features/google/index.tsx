import { useState } from 'react'
import { ExternalLink, Gauge, KeyRound, Search } from 'lucide-react'
import { useSiteContext } from '@/context/site-provider'
import { useAuthStore } from '@/stores/auth-store'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PageHeader, StatCard } from '@/components/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { EmptyPanel, ErrorPanel } from '@/components/states'
import { Button } from '@/components/ui/button'
import { useCopy } from '@/features/reports/shared/copy'
import { dataOf, type FlattenedProvider, type Outcome, type ProviderState } from '@/features/reports/shared/http'
import {
  EndpointTag,
  EnvSetup,
  Facts,
  ProviderSection,
  Segmented,
  SiteScope,
  StateBadge,
  StateNotice,
  TypedSection,
} from '@/features/reports/shared/provider-state'
import {
  useGscReport,
  useGscSites,
  useIntegrationStatus,
  useSetGscProperty,
  useVitals,
  type GscSite,
  type Vitals,
} from '@/features/reports/shared/queries'

const percent = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : (value * 100).toFixed(1) + '%'

const decimal = (value: number | null | undefined) =>
  value == null || !Number.isFinite(value) ? '—' : value.toFixed(1)

/** A p75 value as the provider reported it — no unit is invented, the metric code is the label. */
const metricValue = (code: string, value: number | null) => {
  if (value == null || !Number.isFinite(value)) return '—'
  return code === 'CLS' ? value.toFixed(3) : String(Math.round(value))
}

/**
 * Google — Search Console and the two performance questions, each with its own state.
 *
 * The lab run and the field record are never merged into one score: `lab` and `field` are separate
 * objects, and a URL without field data says so instead of showing zeros. Everything that needs a
 * credential shows the state and the missing key, and nothing else.
 */
export function GoogleFeature() {
  const { c, lang } = useCopy()
  const { siteId, isLoading: sitesLoading } = useSiteContext()
  const permissions = useAuthStore((s) => s.session?.permissions || [])
  const canManage = permissions.includes('website.manage')

  const [dimension, setDimension] = useState<'query' | 'page' | 'querypage'>('query')
  const [strategy, setStrategy] = useState<'mobile' | 'desktop'>('mobile')
  const [scope, setScope] = useState<'page' | 'origin'>('page')
  const [ran, setRan] = useState(false)
  const [wantedSites, setWantedSites] = useState(false)

  const status = useIntegrationStatus(siteId)
  const report = useGscReport(siteId, dimension)
  const sites = useGscSites(siteId, wantedSites)
  const vitals = useVitals(siteId, { url: null, scope, strategy, enabled: ran })
  const setProperty = useSetGscProperty(siteId)

  // The status payload carries three provider answers side by side. `null` means the parent request
  // itself has not answered — a different fact from "this provider has no credential".
  const providers = status.data && status.data.ok ? status.data.data.providers : null
  const gsc = providers?.gsc ?? null
  const psi = providers?.psi ?? null
  /** The property-save mutation answers `{ property }` on success and an error body on refusal. */
  const saveBody = dataOf(setProperty.data)

  const header = (
    <PageHeader
      title={c('goog.title')}
      description={c('goog.subtitle')}
      actions={
        <EndpointTag>
          GET /api/v1/integrations/status · search-console/report · vitals
        </EndpointTag>
      }
    />
  )

  if (!siteId && !sitesLoading) {
    return (
      <div className='grid gap-5'>
        {header}
        <p className='text-sm text-muted-foreground'>{c('common.noSite')}</p>
      </div>
    )
  }

  return (
    <div className='grid gap-5'>
      {header}

      <div className='flex flex-wrap items-center gap-2'>
        <SiteScope />
      </div>

      {/* ---------------------------------------------------------------- Search Console ---- */}
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <Search className='size-4' aria-hidden='true' />
            {c('goog.gscTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <ProviderSection
            outcome={status.data}
            provider={gsc}
            loading={status.isLoading}
            onRetry={() => {
              void status.refetch()
              void report.refetch()
            }}
          >
            {() => (
              <div className='grid gap-2'>
                <div className='flex flex-wrap items-center gap-2'>
                  <StateBadge state='ok' />
                  <span className='text-xs text-muted-foreground'>{c('goog.gscConfigured')}</span>
                </div>
                <Facts
                  rows={[
                    { label: 'clientEmail', value: String(gsc?.clientEmail || '—'), ltr: true },
                    { label: c('goog.property'), value: String(gsc?.property || '—'), ltr: true },
                    {
                      label: 'credentialFingerprint',
                      value: String(gsc?.credentialFingerprint || '—'),
                      ltr: true,
                    },
                  ]}
                />
              </div>
            )}
          </ProviderSection>
          {gsc?.state === 'needs_credentials' ? <a href='#google-setup' className='text-xs text-primary underline'>{lang === 'ar' ? 'إعداد Search Console' : 'Set up Search Console'}</a> : null}

          <div className='grid gap-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                variant='outline'
                size='sm'
                onClick={() => {
                  setWantedSites(true)
                  void sites.refetch()
                }}
              >
                {c('goog.propertiesAction')}
              </Button>
              <EndpointTag>GET /api/v1/integrations/search-console/sites</EndpointTag>
            </div>

            {wantedSites ? (
              <SitesList
                outcome={sites.data}
                loading={sites.isLoading}
                canManage={canManage}
                onUse={(property) => setProperty.mutate(property)}
                saving={setProperty.isPending}
                savedProperty={saveBody?.property ?? null}
                saveFailure={
                  setProperty.data && !setProperty.data.ok
                    ? setProperty.data.failure.message
                    : (saveBody?.detail ?? saveBody?.error?.message ?? null)
                }
              />
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* ---------------------------------------------------------------- report ---- */}
      <Card>
        <CardHeader>
          <CardTitle className='text-sm'>{c('goog.reportTitle')}</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <Segmented
              label={c('rep.dimension')}
              value={dimension}
              onChange={setDimension}
              options={[
                { value: 'query', label: c('rep.dimensionQuery') },
                { value: 'page', label: c('rep.dimensionPage') },
                { value: 'querypage', label: lang === 'ar' ? 'الاستعلامات × الصفحات' : 'Queries × pages' },
              ]}
            />
            <EndpointTag>
              GET /api/v1/integrations/search-console/report?dimension={dimension}
            </EndpointTag>
          </div>

          <TypedSection outcome={report.data} loading={report.isLoading} onRetry={() => void report.refetch()}>
            {(data) => {
              const rows = data.rows || []
              return (
                <div className='grid gap-3'>
                  <div className='grid gap-3 sm:grid-cols-3'>
                    <StatCard
                      label={c('common.rows')}
                      value={formatNumber(data.rowCount ?? rows.length, lang)}
                      hint={
                        data.startDate && data.endDate ? (
                          <bdi dir='ltr'>
                            {data.startDate} → {data.endDate}
                          </bdi>
                        ) : undefined
                      }
                    />
                    <StatCard label={c('rep.clicks')} value={formatNumber(sum('clicks', rows), lang)} />
                    <StatCard label={c('rep.impressions')} value={formatNumber(sum('impressions', rows), lang)} />
                  </div>
                  {data.propertyWarning ? (
                    <StateNotice
                      state={(data.propertyWarning.state || 'unavailable') as ProviderState}
                      detail={data.propertyWarning.detail || null}
                      missing={data.propertyWarning.missing || []}
                    />
                  ) : null}
                  {rows.length === 0 ? (
                    <p className='text-sm text-muted-foreground'>{c('goog.reportBody')}</p>
                  ) : (
                    <ul className='grid gap-1.5'>
                      {rows.slice(0, 25).map((row, index) => (
                        <li
                          key={(row.keys && row.keys[0]) || index}
                          className='grid gap-1 rounded-md border px-2 py-1.5 text-xs sm:grid-cols-[1fr_auto]'
                        >
                          <span className='min-w-0 truncate'>
                            <bdi dir='ltr'>{row.keys && row.keys[0]}</bdi>
                          </span>
                          <span className='flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground tabular-nums'>
                            <span>
                              {c('rep.clicks')}: {formatNumber(row.clicks, lang)}
                            </span>
                            <span>
                              {c('rep.impressions')}: {formatNumber(row.impressions, lang)}
                            </span>
                            <span>
                              {c('rep.ctr')}: {percent(row.ctr)}
                            </span>
                            <span>
                              {c('rep.position')}: {decimal(row.position)}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className='text-[11px] leading-relaxed text-muted-foreground'>{c('goog.reportBody')}</p>
                </div>
              )
            }}
          </TypedSection>
        </CardContent>
      </Card>

      {/* ---------------------------------------------------------------- vitals ---- */}
      <Card>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <Gauge className='size-4' aria-hidden='true' />
            {c('goog.labTitle')} · {c('goog.fieldTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <Segmented
              label={c('goog.strategy')}
              value={strategy}
              onChange={(next) => {
                setStrategy(next)
                setRan(false)
              }}
              options={[
                { value: 'mobile', label: c('goog.mobile') },
                { value: 'desktop', label: c('goog.desktop') },
              ]}
            />
            <Segmented
              label={c('goog.scope')}
              value={scope}
              onChange={(next) => {
                setScope(next)
                setRan(false)
              }}
              options={[
                { value: 'page', label: c('goog.scopePage') },
                { value: 'origin', label: c('goog.scopeOrigin') },
              ]}
            />
            <Button size='sm' onClick={() => setRan(true)} disabled={ran && vitals.isFetching}>
              {c('goog.runAction')}
            </Button>
            <EndpointTag>
              GET /api/v1/integrations/vitals?scope={scope}&amp;strategy={strategy}
            </EndpointTag>
          </div>

          {psi && psi.state !== 'ok' ? (
            <StateNotice
              state={psi.state}
              detail={psi.detail || psi.reason || null}
              missing={Array.isArray(psi.missing) ? psi.missing : []}
              retryAfterMs={typeof psi.retryAfterMs === 'number' ? psi.retryAfterMs : null}
            />
          ) : null}

          {ran ? (
            <TypedSection outcome={vitals.data} loading={vitals.isLoading} onRetry={() => void vitals.refetch()}>
              {(data) => <VitalsBody data={data} />}
            </TypedSection>
          ) : (
            <p className='text-xs leading-relaxed text-muted-foreground'>
              {c('goog.labBody')} {c('goog.fieldBody')}
            </p>
          )}
        </CardContent>
      </Card>

      <Card id='google-setup'>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <KeyRound className='size-4' aria-hidden='true' />
            {c('goog.configTitle')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-2 text-xs leading-relaxed text-muted-foreground'>
          <EnvSetup
            title={c('setup.envTitle')}
            rows={[
              {
                name: 'YOUST_GSC_SERVICE_ACCOUNT',
                requirement: c('setup.required'),
                purpose: c('goog.setupGscPurpose'),
              },
              {
                name: 'GOOGLE_APPLICATION_CREDENTIALS',
                requirement: c('setup.fallback'),
                purpose: c('goog.setupGscPurpose'),
              },
              {
                name: 'YOUST_PSI_API_KEY',
                requirement: c('setup.required'),
                purpose: c('goog.setupPsiPurpose'),
              },
              {
                name: 'PSI_API_KEY · GOOGLE_API_KEY',
                requirement: c('setup.fallback'),
                purpose: c('goog.setupPsiPurpose'),
              },
              {
                name: 'YOUST_INTEGRATIONS_KEY',
                requirement: c('setup.optional'),
                purpose: c('goog.setupVaultPurpose'),
              },
            ]}
            note={c('goog.setupNote')}
          />
          <p>{c('goog.configProperty')}</p>
          <p>{c('goog.vaultNote')}</p>
          <a
            href='https://search.google.com/search-console'
            target='_blank'
            rel='noreferrer'
            className='inline-flex w-fit items-center gap-1 text-foreground underline underline-offset-4'
          >
            Search Console
            <ExternalLink className='size-3' aria-hidden='true' />
          </a>
        </CardContent>
      </Card>
    </div>
  )
}

/**
 * The property list. The ok body of this endpoint is a bare JSON array (the server merges the
 * typed state into an array, which JSON drops), so a 200 array *is* the ok signal here and an
 * object with a `state` is the refusal. Handled explicitly instead of pretending otherwise.
 */
function SitesList({
  outcome,
  loading,
  canManage,
  onUse,
  saving,
  savedProperty,
  saveFailure,
}: {
  outcome: Outcome<GscSite[] | FlattenedProvider> | undefined
  loading: boolean
  canManage: boolean
  onUse: (property: string) => void
  saving: boolean
  savedProperty: string | null
  saveFailure: string | null
}) {
  const { c } = useCopy()
  const body = dataOf(outcome)
  const refusal = body && !Array.isArray(body) && body.state !== 'ok' ? body : null
  const rows = body && !refusal ? siteRows(body) : null

  if (loading && !outcome) return <p className='text-xs text-muted-foreground'>{c('common.loading')}</p>
  if (!outcome) return null
  if (!outcome.ok) return <ErrorPanel error={outcome.failure} />
  if (refusal) {
    return (
      <StateNotice
        state={refusal.state}
        detail={refusal.detail || refusal.reason || null}
        missing={Array.isArray(refusal.missing) ? refusal.missing : []}
      />
    )
  }
  if (!rows) return null
  if (!rows.length) return <EmptyPanel title={c('goog.propertiesEmpty')} body={c('goog.propertiesEmptyBody')} />

  return (
    <div className='grid gap-2'>
      <ul className='grid gap-1.5'>
        {rows.map((row) => (
          <li key={row.property} className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1.5'>
            <span className='min-w-0 break-all text-xs'>
              <bdi dir='ltr'>{row.property}</bdi>
            </span>
            <span className='flex items-center gap-2'>
              {row.permissionLevel ? (
                <Badge variant='outline' className='font-mono text-[10px]'>
                  <bdi dir='ltr'>{row.permissionLevel}</bdi>
                </Badge>
              ) : null}
              {savedProperty === row.property ? (
                <Badge variant='secondary'>{c('goog.propertySaved')}</Badge>
              ) : (
                <Button
                  size='sm'
                  variant='outline'
                  disabled={!canManage || saving}
                  title={!canManage ? c('goog.propertyNeedsPermission') : undefined}
                  onClick={() => onUse(row.property)}
                >
                  {c('goog.setProperty')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {!canManage ? <p className='text-[11px] text-muted-foreground'>{c('goog.propertyNeedsPermission')}</p> : null}
      {saveFailure ? <p className='text-[11px] text-status-bad'>{saveFailure}</p> : null}
    </div>
  )
}

function VitalsBody({ data }: { data: Vitals }) {
  const { c, lang } = useCopy()
  const scores: { label: string; value: number | null }[] = data.lab
    ? [
        { label: c('goog.performance'), value: data.lab.performance },
        { label: c('goog.seo'), value: data.lab.seo },
        { label: c('goog.accessibility'), value: data.lab.accessibility },
        { label: c('goog.bestPractices'), value: data.lab.bestPractices },
      ]
    : []
  const fieldMetrics = data.scope ? data.metrics : data.field?.metrics
  const collection = data.collectionPeriod || data.field?.collectionPeriod || null

  return (
    <div className='grid gap-4'>
      {data.scope ? (
        <p className='text-xs text-muted-foreground'>
          {c('goog.fieldTitle')} · <bdi dir='ltr'>{data.target || '—'}</bdi>
          {data.overall ? (
            <>
              {' '}
              · <bdi dir='ltr'>{data.overall}</bdi>
            </>
          ) : null}
        </p>
      ) : null}

      {scores.length ? (
        <div className='grid gap-3 sm:grid-cols-4'>
          {scores.map((score) => (
            <StatCard key={score.label} label={score.label} value={score.value == null ? '—' : String(score.value)} />
          ))}
        </div>
      ) : null}

      {data.lab ? (
        <section className='grid gap-2'>
          <h3 className='text-xs font-medium text-muted-foreground'>{c('goog.labMetrics')}</h3>
          <FieldTable metrics={Object.fromEntries(Object.entries(data.lab.metrics).map(([code, value]) => [code, { code, p75: value, rating: null }]))} lang={lang} />
          {data.lab.missing.length ? (
            <p className='text-[11px] text-muted-foreground'>
              {c('goog.missingMetrics')}: <bdi dir='ltr'>{data.lab.missing.join(', ')}</bdi>
            </p>
          ) : null}
        </section>
      ) : null}

      <section className='grid gap-2'>
        <h3 className='text-xs font-medium text-muted-foreground'>{c('goog.fieldMetrics')}</h3>
        {fieldMetrics && Object.keys(fieldMetrics).length ? (
          <FieldTable metrics={fieldMetrics} lang={lang} />
        ) : (
          <p className='text-xs leading-relaxed text-muted-foreground'>{c('goog.noFieldData')}</p>
        )}
        {collection ? (
          <p className='text-[11px] text-muted-foreground'>
            {c('goog.collected')}:{' '}
            <bdi dir='ltr'>
              {dateOf(collection.firstDate)} → {dateOf(collection.lastDate)}
            </bdi>
          </p>
        ) : null}
        {data.fieldReason ? (
          <p className='text-[11px] text-muted-foreground'>
            {c('state.reason')}: <bdi dir='ltr'>{data.fieldReason}</bdi>
          </p>
        ) : null}
      </section>
    </div>
  )
}

const RATING_CLASS: Record<string, string> = {
  good: 'border-status-good/40 text-status-good',
  'needs-improvement': 'border-status-warning/50 text-status-warning',
  poor: 'border-status-bad/40 text-status-bad',
  unknown: 'border-border text-muted-foreground',
}

const RATING_LABEL: Record<string, 'goog.rating.good' | 'goog.rating.needs-improvement' | 'goog.rating.poor' | 'goog.rating.unknown'> = {
  good: 'goog.rating.good',
  'needs-improvement': 'goog.rating.needs-improvement',
  poor: 'goog.rating.poor',
  unknown: 'goog.rating.unknown',
}

function FieldTable({
  metrics,
  lang,
}: {
  metrics: Record<string, { code: string; p75: number | null; rating?: string | null; good?: number | null; needsWork?: number | null; poor?: number | null }>
  lang: 'ar' | 'en'
}) {
  const { c } = useCopy()
  return (
    <ul className='grid gap-1.5 sm:grid-cols-2'>
      {Object.entries(metrics).map(([code, metric]) => (
        <li key={code} className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs'>
          <span className='font-mono text-[11px]'>
            <bdi dir='ltr'>{code}</bdi>
          </span>
          <span className='flex items-center gap-2 tabular-nums text-muted-foreground'>
            <span>
              p75 <bdi dir='ltr'>{metricValue(code, metric.p75)}</bdi>
            </span>
            {metric.good != null ? (
              <span className='text-[11px]'>
                <bdi dir='ltr'>{formatNumber(metric.good, lang)}%</bdi>
              </span>
            ) : null}
            {metric.rating ? (
              <Badge variant='outline' className={cn('border', RATING_CLASS[metric.rating] || '')}>
                {c(RATING_LABEL[metric.rating] || 'goog.rating.unknown')}
              </Badge>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  )
}

const isSite = (value: unknown): value is GscSite =>
  !!value && typeof value === 'object' && typeof (value as GscSite).property === 'string'

/**
 * The property list. `GET /api/v1/integrations/search-console/sites` answers `flatten(value)`, and
 * `value` is an array — `Object.assign` therefore turns it into an index-keyed object
 * (`{"0":{…},"1":{…},"state":"ok"}`), which is what the JSON body really is. A plain array is
 * accepted too so the reader keeps working if the server ever stops flattening a list.
 */
function siteRows(body: GscSite[] | FlattenedProvider): GscSite[] {
  if (Array.isArray(body)) return body.filter(isSite)
  return Object.entries(body)
    .filter(([key, value]) => /^\d+$/.test(key) && isSite(value))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, value]) => value as GscSite)
}

function dateOf(date?: { year: number; month: number; day: number } | null): string {
  if (!date) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`
}

/** Sum of a provider column — a real sum of real rows, never an estimate. */
function sum(key: 'clicks' | 'impressions', rows: { clicks: number | null; impressions: number | null }[]): number {
  return rows.reduce((total, row) => total + (typeof row[key] === 'number' ? (row[key] as number) : 0), 0)
}
