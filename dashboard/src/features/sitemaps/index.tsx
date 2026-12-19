import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ExternalLink, FileCode2, Map, RefreshCw, SearchCheck } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { useSiteSettings } from '@/hooks/use-api'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatNumber } from '@/lib/format'
import type { SiteSettings } from '@/lib/types'
import {
  fetchRawDocument,
  fetchRobots,
  fetchSitemap,
  type RawDocument,
  type RobotsResponse,
  type SitemapResponse,
} from '@/features/technical/api'
import { useTechT } from '@/features/technical/messages'

/** Host comparison for the two base URLs: protocol and trailing slash are not the difference. */
function sameHost(a: string, b: string) {
  const host = (value: string) =>
    String(value || '')
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '')
      .replace(/:\d+$/, '')
  return !!a && !!b && host(a) === host(b)
}

/** `GET /api/v1/websites/:id/settings` answers either `{settings}` or the settings themselves. */
function readSettingsBaseUrl(data: { settings: SiteSettings } | SiteSettings | undefined) {
  if (!data) return ''
  const settings = (data as { settings?: SiteSettings }).settings || (data as SiteSettings)
  return String(settings?.baseUrl || '').replace(/\/+$/, '')
}

/** The first `Sitemap:` line the server emitted for robots.txt. */
function readRobotsSitemapLine(robots: RobotsResponse | undefined) {
  const settings = (robots?.settings || {}) as { sitemaps?: string[] }
  return Array.isArray(settings.sitemaps) ? String(settings.sitemaps[0] || '') : ''
}

/**
 * Sitemaps & robots — the two public documents the product serves, plus the structure it built
 * them from.
 *
 *   GET /sitemap.xml?site=:id        the document itself (public by design, no session)
 *   GET /robots.txt?site=:id         the document itself
 *   GET /api/v1/integrations/sitemap how many URLs, which records were excluded and why
 *   GET /api/v1/integrations/robots  the stored settings, their validation and the emitted text
 *
 * When the website has no absolute origin the raw document answers 503 NOT_CONFIGURED; that
 * answer is shown verbatim with its reason instead of an empty document.
 */
export function SitemapsFeature() {
  const { t } = useI18n()
  const tt = useTechT()
  const { siteId } = useSiteContext()
  const settings = useSiteSettings(siteId)

  const sitemap = useQuery({
    queryKey: ['integrations-sitemap', siteId || 'none'],
    queryFn: () => fetchSitemap(siteId as string),
    enabled: !!siteId,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })
  const robots = useQuery({
    queryKey: ['integrations-robots', siteId || 'none'],
    queryFn: () => fetchRobots(siteId as string),
    enabled: !!siteId,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })
  const rawSitemap = useQuery({
    queryKey: ['raw-document', 'sitemap', siteId || 'none'],
    queryFn: () => fetchRawDocument('sitemap', siteId as string),
    enabled: !!siteId,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })
  const rawRobots = useQuery({
    queryKey: ['raw-document', 'robots', siteId || 'none'],
    queryFn: () => fetchRawDocument('robots', siteId as string),
    enabled: !!siteId,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })

  // The three values the two documents and the configuration are built from, each from its own
  // source. Nothing here is inferred: the document host is what the sitemap API reported, the
  // settings host is what the settings endpoint stores, and the robots line is what the server
  // wrote into robots.txt.
  const docBaseUrl = sitemap.data?.baseUrl ?? ''
  const settingsBaseUrl = readSettingsBaseUrl(settings.data)
  const robotsSitemapLine = readRobotsSitemapLine(robots.data)

  if (!siteId) {
    return (
      <div className='grid gap-5'>
        <PageHeader title={tt('map.title')} description={tt('map.subtitle')} />
        <EmptyPanel title={t('pages.selectSite')} body={tt('tech.sitesNone')} />
      </div>
    )
  }

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={tt('map.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {tt('map.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Map className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{tt('map.endpoint')}</bdi>
            </span>
          </span>
        }
      />

      <Card data-testid='sitemap-hosts'>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-sm'>
            <FileCode2 className='size-4' aria-hidden='true' />
            {tt('map.config')}
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3 text-sm'>
          <dl className='grid gap-3'>
            <div className='grid gap-1'>
              <dt className='text-xs text-muted-foreground'>{tt('map.baseUrl')} · source: <bdi dir='ltr'>{sitemap.data?.baseUrlSource || '—'}</bdi></dt>
              <dd className='flex flex-wrap items-center gap-2'>
                {docBaseUrl ? (
                  <Badge variant='outline' className='font-mono text-[11px]'>
                    <bdi dir='ltr'>{docBaseUrl}</bdi>
                  </Badge>
                ) : (
                  <Badge variant='outline' className='text-[11px] text-status-bad'>
                    {tt('map.noBaseUrl')}
                  </Badge>
                )}
                <span className='text-[11px] text-muted-foreground'>{tt('map.srcDocs')}</span>
              </dd>
            </div>

            <div className='grid gap-1 border-t pt-2'>
              <dt className='text-xs text-muted-foreground'>{tt('map.settingsBaseUrl')}</dt>
              <dd className='flex flex-wrap items-center gap-2'>
                {settingsBaseUrl ? (
                  <Badge variant='outline' className='font-mono text-[11px]'>
                    <bdi dir='ltr'>{settingsBaseUrl}</bdi>
                  </Badge>
                ) : (
                  <span className='text-[11px] text-muted-foreground'>—</span>
                )}
                {settingsBaseUrl && docBaseUrl && !sameHost(settingsBaseUrl, docBaseUrl) ? (
                  <Badge variant='destructive' className='text-[10px]' data-testid='sitemap-settings-overridden'>
                    {tt('map.settingsNotUsed')}
                  </Badge>
                ) : null}
                <span className='text-[11px] text-muted-foreground'>{tt('map.srcSettings')}</span>
              </dd>
            </div>

            <div className='grid gap-1 border-t pt-2'>
              <dt className='text-xs text-muted-foreground'>{tt('map.robotsSitemapLine')}</dt>
              <dd className='flex flex-wrap items-center gap-2'>
                <Badge variant='outline' className='font-mono text-[11px]'>
                  <bdi dir='ltr'>{robotsSitemapLine || '—'}</bdi>
                </Badge>
                <span className='text-[11px] text-muted-foreground'>{tt('map.srcRobots')}</span>
              </dd>
            </div>
          </dl>

          {docBaseUrl && settingsBaseUrl ? (
            <p
              className={
                'rounded-lg border p-2 text-[11px] ' +
                (sameHost(settingsBaseUrl, docBaseUrl)
                  ? 'text-muted-foreground'
                  : 'border-status-warning/40 text-status-warning')
              }
              data-testid='sitemap-host-verdict'
            >
              {sameHost(settingsBaseUrl, docBaseUrl) ? tt('map.hostsAgree') : tt('map.hostsMismatch')}
            </p>
          ) : null}

          <p className='text-xs text-muted-foreground'>{tt('map.configBody')}</p>
          {docBaseUrl ? (
            <p className='text-[11px] text-muted-foreground'>{tt('map.baseUrlReadonly')}</p>
          ) : (
            <p className='text-[11px] text-status-bad'>{tt('map.noBaseUrlBody')}</p>
          )}
        </CardContent>
      </Card>

      <div className='grid gap-4 xl:grid-cols-2'>
        <SitemapCard
          sitemap={sitemap.data}
          error={sitemap.error}
          loading={sitemap.isLoading}
          onRetry={() => {
            void sitemap.refetch()
            void rawSitemap.refetch()
          }}
          raw={rawSitemap.data}
          rawLoading={rawSitemap.isLoading}
          rawError={rawSitemap.error}
        />
        <RobotsCard
          robots={robots.data}
          error={robots.error}
          loading={robots.isLoading}
          onRetry={() => {
            void robots.refetch()
            void rawRobots.refetch()
          }}
          raw={rawRobots.data}
          rawLoading={rawRobots.isLoading}
          rawError={rawRobots.error}
        />
      </div>

      <p className='text-[11px] text-muted-foreground'>{tt('map.publicNote')}</p>
    </div>
  )
}

function SitemapCard({
  sitemap,
  error,
  loading,
  onRetry,
  raw,
  rawLoading,
  rawError,
}: {
  sitemap?: SitemapResponse
  error: unknown
  loading: boolean
  onRetry: () => void
  raw?: RawDocument
  rawLoading: boolean
  rawError: unknown
}) {
  const tt = useTechT()
  const { lang } = useI18n()
  const excluded = sitemap?.excluded ?? []

  return (
    <Card>
      <CardHeader className='flex flex-row items-center justify-between gap-2'>
        <CardTitle className='flex items-center gap-2 text-sm'>
          <Map className='size-4' aria-hidden='true' />
          {tt('map.sitemap')}
        </CardTitle>
        <div className='flex items-center gap-1'>
          <Button variant='ghost' size='sm' onClick={onRetry} data-testid='sitemap-reload'>
            <RefreshCw className='size-3.5' />
            {tt('map.reload')}
          </Button>
          <Button variant='ghost' size='sm' asChild>
            <a href={'/sitemap.xml?site=' + encodeURIComponent(sitemap?.websiteId || '')} target='_blank' rel='noreferrer'>
              <ExternalLink className='size-3.5' />
              <span className='sr-only'>{tt('map.openDoc')}</span>
            </a>
          </Button>
        </div>
      </CardHeader>
      <CardContent className='grid gap-3 text-sm'>
        {error ? (
          <ErrorPanel error={error} onRetry={onRetry} />
        ) : loading ? (
          <LoadingPanel rows={3} label={tt('map.loading')} />
        ) : (
          <>
            {sitemap && sitemap.baseUrl === null ? (
              <p className='flex items-start gap-2 rounded-lg border border-status-bad/40 p-2 text-xs text-status-bad'>
                <AlertTriangle className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
                <span>{tt('map.noBaseUrlBody')}</span>
              </p>
            ) : null}
            <dl className='grid grid-cols-2 gap-2 text-xs sm:grid-cols-4'>
              <div>
                <dt className='text-muted-foreground'>{tt('map.kind')}</dt>
                <dd className='font-medium'>
                  {sitemap?.kind === 'index' ? tt('map.index') : sitemap ? tt('map.urlset') : '—'}
                </dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>{tt('map.urls')}</dt>
                <dd className='font-medium tabular-nums'>{formatNumber(sitemap?.count, lang)}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>{tt('map.parts')}</dt>
                <dd className='font-medium tabular-nums'>{formatNumber(sitemap?.parts.length, lang)}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>{tt('map.excluded')}</dt>
                <dd className='font-medium tabular-nums'>{formatNumber(excluded.length, lang)}</dd>
              </div>
            </dl>

            {sitemap?.parts.length && sitemap.kind === 'index' ? (
              <ul className='grid gap-1 text-[11px]'>
                {sitemap.parts.map((part) => (
                  <li key={part.filename || 'single'} className='flex items-center justify-between gap-2 border-b pb-1'>
                    <bdi dir='ltr' className='font-mono'>
                      {part.filename || '—'}
                    </bdi>
                    <span className='tabular-nums text-muted-foreground'>{formatNumber(part.count, lang)}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className='grid gap-1'>
              <p className='text-xs font-medium'>{tt('map.excluded')}</p>
              {excluded.length === 0 ? (
                <p className='text-[11px] text-muted-foreground'>{tt('map.excludedNone')}</p>
              ) : (
                <ul className='grid gap-1 text-[11px]'>
                  {excluded.map((row, index) => (
                    <li key={String(row.url) + index} className='flex items-center justify-between gap-2'>
                      <bdi dir='ltr' className='truncate'>
                        {row.url || '—'}
                      </bdi>
                      <Badge variant='outline' className='shrink-0 text-[10px]'>
                        <bdi dir='ltr'>{row.reason}</bdi>
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              <p className='text-[10px] text-muted-foreground'>{tt('map.excludedBody')}</p>
              {excluded.some((row) => row.reason === 'canonicalised_elsewhere') ? (
                <p className='text-[10px] text-status-warning' data-testid='sitemap-reason-canonical'>
                  {tt('map.reasonCanonical')}
                </p>
              ) : null}
            </div>

            <RawDocumentView
              raw={raw}
              loading={rawLoading}
              error={rawError}
              title={tt('map.raw')}
              testId='sitemap-raw'
              lang={lang}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}

function RobotsCard({
  robots,
  error,
  loading,
  onRetry,
  raw,
  rawLoading,
  rawError,
}: {
  robots?: RobotsResponse
  error: unknown
  loading: boolean
  onRetry: () => void
  raw?: RawDocument
  rawLoading: boolean
  rawError: unknown
}) {
  const tt = useTechT()
  const { lang } = useI18n()
  const settings = (robots?.settings || {}) as {
    groups?: { userAgent?: string[]; rules?: { type?: string; path?: string }[]; crawlDelay?: number | null }[]
    sitemaps?: string[]
  }
  const groups = settings.groups ?? []
  const sitemaps = settings.sitemaps ?? []
  const ruleCount = groups.reduce((sum, group) => sum + (group.rules?.length ?? 0), 0)

  return (
    <Card>
      <CardHeader className='flex flex-row items-center justify-between gap-2'>
        <CardTitle className='flex items-center gap-2 text-sm'>
          <SearchCheck className='size-4' aria-hidden='true' />
          {tt('map.robots')}
        </CardTitle>
        <div className='flex items-center gap-1'>
          <Button variant='ghost' size='sm' onClick={onRetry} data-testid='robots-reload'>
            <RefreshCw className='size-3.5' />
            {tt('map.reload')}
          </Button>
          <Button variant='ghost' size='sm' asChild>
            <a href={'/robots.txt?site=' + encodeURIComponent(robots?.websiteId || '')} target='_blank' rel='noreferrer'>
              <ExternalLink className='size-3.5' />
              <span className='sr-only'>{tt('map.openDoc')}</span>
            </a>
          </Button>
        </div>
      </CardHeader>
      <CardContent className='grid gap-3 text-sm'>
        {error ? (
          <ErrorPanel error={error} onRetry={onRetry} />
        ) : loading ? (
          <LoadingPanel rows={3} label={tt('map.loading')} />
        ) : (
          <>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant='outline' className={robots?.valid ? 'text-status-good' : 'text-status-bad'}>
                {robots?.valid ? tt('map.robotsValid') : tt('map.robotsInvalid')}
              </Badge>
              <span className='text-[11px] text-muted-foreground'>
                {groups.length > 0 ? tt('map.robotsStored') : tt('map.robotsDefault')}
              </span>
            </div>

            <dl className='grid grid-cols-2 gap-2 text-xs sm:grid-cols-3'>
              <div>
                <dt className='text-muted-foreground'>{tt('map.robotsGroups')}</dt>
                <dd className='font-medium tabular-nums'>{formatNumber(groups.length, lang)}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>{tt('map.robotsRules')}</dt>
                <dd className='font-medium tabular-nums'>{formatNumber(ruleCount, lang)}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground'>{tt('map.robotsSitemaps')}</dt>
                <dd className='font-medium tabular-nums'>{formatNumber(sitemaps.length, lang)}</dd>
              </div>
            </dl>

            {groups.length ? (
              <ul className='grid gap-1 text-[11px]'>
                {groups.map((group, index) => (
                  <li key={index} className='grid gap-0.5 border-b pb-1 last:border-0'>
                    <span>
                      <bdi dir='ltr' className='font-mono'>
                        User-agent: {(group.userAgent || []).join(', ') || '*'}
                      </bdi>
                    </span>
                    {(group.rules || []).map((rule, i) => (
                      <span key={i} className='text-muted-foreground'>
                        <bdi dir='ltr' className='font-mono'>
                          {rule.type === 'allow' ? 'Allow: ' : 'Disallow: '}
                          {rule.path || ''}
                        </bdi>
                      </span>
                    ))}
                    {group.crawlDelay != null ? (
                      <span className='text-muted-foreground'>
                        <bdi dir='ltr' className='font-mono'>Crawl-delay: {group.crawlDelay}</bdi>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            {(robots?.errors.length || robots?.warnings.length) ? (
              <div className='grid gap-1 text-[11px]'>
                {robots?.errors.length ? (
                  <div>
                    <p className='font-medium text-status-bad'>{tt('map.robotsErrors')}</p>
                    <ul className='grid list-disc ps-4 text-muted-foreground'>
                      {robots.errors.map((e) => (
                        <li key={e.code + e.path}>
                          <bdi dir='ltr' className='font-mono'>
                            {e.code}
                          </bdi>{' '}
                          — {e.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {robots?.warnings.length ? (
                  <div>
                    <p className='font-medium text-status-warning'>{tt('map.robotsWarnings')}</p>
                    <ul className='grid list-disc ps-4 text-muted-foreground'>
                      {robots.warnings.map((w) => (
                        <li key={w.code + w.path}>
                          <bdi dir='ltr' className='font-mono'>
                            {w.code}
                          </bdi>{' '}
                          — {w.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}

            <RawDocumentView
              raw={raw}
              loading={rawLoading}
              error={rawError}
              title={tt('map.raw')}
              testId='robots-raw'
              lang={lang}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}

/** The document exactly as it came over HTTP, or the server's own refusal with its reason. */
function RawDocumentView({
  raw,
  loading,
  error,
  title,
  testId,
  lang,
}: {
  raw?: RawDocument
  loading: boolean
  error: unknown
  title: string
  testId: string
  lang: 'ar' | 'en'
}) {
  const tt = useTechT()
  if (error) return <ErrorPanel error={error} />
  if (loading || !raw) return <LoadingPanel rows={2} label={tt('map.loading')} />

  const lines = raw.text ? raw.text.split('\n').filter((line, i, all) => i < all.length - 1 || line !== '') : []
  const shown = lines.slice(0, 60)

  return (
    <div className='grid gap-1'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-xs font-medium'>
          {title} <span className='font-normal text-muted-foreground'>· {tt('map.rawNote')}</span>
        </p>
        <span className='text-[10px] text-muted-foreground' data-testid={testId + '-status'}>
          <bdi dir='ltr'>
            {tt('map.status', {
              status: formatNumber(raw.status, lang),
              type: raw.contentType || '—',
            })}
          </bdi>
        </span>
      </div>
      {!raw.ok ? (
        <p className='flex items-start gap-2 rounded-lg border border-status-bad/40 p-2 text-xs text-status-bad'>
          <AlertTriangle className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
          <span>
            <b>{tt('map.refused')}</b>
            {raw.errorCode ? (
              <>
                {' — '}
                <bdi dir='ltr' className='font-mono'>
                  {raw.errorCode}
                </bdi>
              </>
            ) : null}
            {raw.errorMessage ? ': ' + raw.errorMessage : null}
          </span>
        </p>
      ) : null}
      {lines.length === 0 ? (
        <p className='text-xs text-muted-foreground'>{tt('map.emptyDoc')}</p>
      ) : (
        <pre
          className='max-h-64 overflow-auto rounded-lg border bg-muted/40 p-2 text-[11px] leading-relaxed'
          dir='ltr'
          data-testid={testId}
        >
          <code>{shown.join('\n')}</code>
        </pre>
      )}
      {lines.length > shown.length ? (
        <p className='text-[10px] text-muted-foreground'>
          {tt('tech.filtered', { n: formatNumber(shown.length, lang), total: tt('map.bytes', { n: formatNumber(lines.length, lang) }) })}
        </p>
      ) : null}
    </div>
  )
}
