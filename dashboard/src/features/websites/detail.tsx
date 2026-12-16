import { Link } from '@tanstack/react-router'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteDetail } from '@/hooks/use-api'
import { useSetBreadcrumbTail } from '@/context/breadcrumb-store'
import { formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { PageHeader, StatCard } from '@/components/page-header'
import { ErrorPanel, LoadingPanel } from '@/components/states'
import { AssessmentBadge, SiteStatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

/** One website, from GET /api/admin/sites/:id — health by assessment, latest pages, revisions. */
export function WebsiteDetailFeature({ siteId }: { siteId: string }) {
  const { lang, t } = useI18n()
  const detail = useSiteDetail(siteId)
  const data = detail.data

  useSetBreadcrumbTail([{ label: data?.site.name || siteId }], [data?.site.name, siteId])

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={data?.site.name || t('site.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
            <bdi dir='ltr'>{data?.site.baseUrl || '—'}</bdi>
            {data ? <SiteStatusBadge status={data.siteStatus} /> : null}
          </span>
        }
        actions={
          <Button variant='outline' size='sm' asChild>
            <Link to='/websites'>
              <ArrowLeft className='size-4 rtl:rotate-180' />
              {t('nav.websites')}
            </Link>
          </Button>
        }
      />

      {detail.isLoading ? (
        <LoadingPanel rows={4} />
      ) : detail.error ? (
        <ErrorPanel error={detail.error} onRetry={() => void detail.refetch()} />
      ) : data ? (
        <>
          <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
            <StatCard
              label={t('common.pages')}
              value={formatNumber(data.pages.total, lang)}
              hint={`${formatNumber(data.pages.analysed, lang)} ${t('common.analysed')} · ${formatNumber(data.pages.stale, lang)} ${t('common.stale')}`}
            />
            <StatCard
              label={t('common.seoScore')}
              value={data.scores.seo === null ? '—' : formatNumber(data.scores.seo, lang)}
              hint={`${formatNumber(data.scores.seoPages, lang)} ${t('common.pages')}`}
            />
            <StatCard
              label={t('common.readability')}
              value={data.scores.readability === null ? '—' : formatNumber(data.scores.readability, lang)}
              hint={`${formatNumber(data.scores.readabilityPages, lang)} ${t('common.pages')}`}
            />
            <StatCard
              label={t('common.lastAnalysed')}
              value={data.lastAnalysedAt ? formatDate(data.lastAnalysedAt, lang) : t('common.never')}
              hint={
                <>
                  {t('site.capabilities')}: {data.capabilities.read ? t('site.canRead') : '—'}
                  {data.capabilities.analyse ? ' · ' + t('site.canAnalyse') : ''}
                </>
              }
            />
          </div>

          <section className='overflow-hidden rounded-xl border bg-card'>
            <header className='border-b px-4 py-3'>
              <h2 className='text-sm font-semibold'>{t('site.health')}</h2>
            </header>
            {data.health.assessments.length === 0 ? (
              <p className='px-4 py-6 text-sm text-muted-foreground'>{t('common.empty')}</p>
            ) : (
              <div className='overflow-x-auto'>
                <table className='w-full min-w-[560px] text-sm'>
                  <thead className='bg-muted/40 text-xs text-muted-foreground'>
                    <tr>
                      <th className='px-4 py-2 text-start font-medium'>{t('site.assessment')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('site.category')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('site.bad')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('site.ok')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('site.good')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.health.assessments.map((row) => (
                      <tr key={row.id} className='border-t'>
                        <td className='px-4 py-2 font-mono text-xs'>
                          <bdi dir='ltr'>{row.id}</bdi>
                        </td>
                        <td className='px-4 py-2 text-xs text-muted-foreground'>
                          {row.category === 'readability' ? t('common.readability') : t('common.seoScore')}
                        </td>
                        <td className='px-4 py-2 tabular-nums text-status-bad'>{formatNumber(row.bad, lang)}</td>
                        <td className='px-4 py-2 tabular-nums text-status-warning'>{formatNumber(row.ok, lang)}</td>
                        <td className='px-4 py-2 tabular-nums text-status-good'>{formatNumber(row.good, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <footer className='flex flex-wrap gap-2 border-t px-4 py-2 text-[11px] text-muted-foreground'>
              <AssessmentBadge rating='bad' />
              <AssessmentBadge rating='ok' />
              <AssessmentBadge rating='good' />
            </footer>
          </section>

          <section className='overflow-hidden rounded-xl border bg-card'>
            <header className='flex items-center justify-between border-b px-4 py-3'>
              <h2 className='text-sm font-semibold'>{t('site.latestPages')}</h2>
              <Link to='/pages' className='text-xs font-medium text-primary hover:underline'>
                {t('site.pagesLink')}
              </Link>
            </header>
            {data.pageRows.length === 0 ? (
              <p className='px-4 py-6 text-sm text-muted-foreground'>{t('pages.empty')}</p>
            ) : (
              <div className='overflow-x-auto'>
                <table className='w-full min-w-[640px] text-sm'>
                  <thead className='bg-muted/40 text-xs text-muted-foreground'>
                    <tr>
                      <th className='px-4 py-2 text-start font-medium'>{t('pages.titleCol')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('pages.path')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('sites.seo')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('sites.readability')}</th>
                      <th className='px-4 py-2 text-start font-medium'>{t('pages.state')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pageRows.map((row) => (
                      <tr key={row.id} className='border-t'>
                        <td className='max-w-64 px-4 py-2'>
                          <Link
                            to='/pages/$pageId'
                            params={{ pageId: row.id }}
                            search={{ site: siteId }}
                            className='truncate hover:underline'
                          >
                            {row.title || t('page.title')}
                          </Link>
                        </td>
                        <td className='max-w-64 px-4 py-2 text-xs text-muted-foreground'>
                          <bdi dir='ltr'>{pathOf(row.url) || row.id}</bdi>
                        </td>
                        <td className='px-4 py-2 tabular-nums'>{row.seo === null ? '—' : formatNumber(row.seo, lang)}</td>
                        <td className='px-4 py-2 tabular-nums'>
                          {row.readability === null ? '—' : formatNumber(row.readability, lang)}
                        </td>
                        <td className='px-4 py-2'>
                          {row.stale ? (
                            <Badge variant='outline' className='text-xs text-status-warning'>
                              {t('common.stale')}
                            </Badge>
                          ) : row.analysed ? (
                            <Badge variant='outline' className='text-xs'>
                              {t('common.analysed')}
                            </Badge>
                          ) : (
                            <Badge variant='outline' className='text-xs text-muted-foreground'>
                              {t('common.unanalysed')}
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
              {formatNumber(data.pageRowCount, lang)} {t('common.of')} {formatNumber(data.pages.total, lang)}
            </footer>
          </section>

          <div className='grid gap-4 lg:grid-cols-2'>
            <section className='rounded-xl border bg-card p-4'>
              <h2 className='text-sm font-semibold'>{t('site.revisions')}</h2>
              <dl className='mt-3 grid grid-cols-2 gap-2 text-sm'>
                <dt className='text-muted-foreground'>{t('common.updated')}</dt>
                <dd className='tabular-nums'>
                  {formatNumber(data.revisions.recent, lang)} / {formatNumber(data.revisions.total, lang)}
                </dd>
                <dt className='text-muted-foreground'>{t('rev.at')}</dt>
                <dd className='tabular-nums'>
                  {formatNumber(data.revisions.windowDays, lang)} {t('common.days')}
                </dd>
                <dt className='text-muted-foreground'>{t('common.pages')}</dt>
                <dd className='tabular-nums'>{formatNumber(data.revisions.scannedPages ?? null, lang)}</dd>
              </dl>
              {!data.revisions.windowApplied ? (
                <p className='mt-2 text-[11px] text-status-warning'>
                  {t('rev.noneBody')} · {t('common.stale')}
                </p>
              ) : null}
              <Button variant='outline' size='sm' className='mt-3' asChild>
                <Link to='/revisions'>
                  {t('nav.revisions')}
                  <ExternalLink className='size-3' />
                </Link>
              </Button>
            </section>

            <section className='rounded-xl border bg-card p-4'>
              <h2 className='text-sm font-semibold'>{t('site.settings')}</h2>
              <dl className='mt-3 grid gap-2 text-sm'>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>{t('set.name')}</dt>
                  <dd className='truncate'>{data.settings.name || '—'}</dd>
                </div>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>{t('set.baseUrl')}</dt>
                  <dd className='truncate text-xs'>
                    <bdi dir='ltr'>{data.settings.baseUrl || '—'}</bdi>
                  </dd>
                </div>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>{t('set.separator')}</dt>
                  <dd className='truncate'>{data.settings.sep || '—'}</dd>
                </div>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>{t('set.defaults')}</dt>
                  <dd className='tabular-nums'>{formatNumber(data.settings.defaults.length, lang)}</dd>
                </div>
                <div className='flex items-center justify-between gap-2'>
                  <dt className='text-muted-foreground'>{t('set.templates')}</dt>
                  <dd className='tabular-nums'>{formatNumber(data.settings.templates.length, lang)}</dd>
                </div>
              </dl>
              <p className='mt-3 text-[11px] text-muted-foreground'>
                {t('dash.generatedAt')}: <bdi dir='ltr'>{data.generatedAt}</bdi>
              </p>
            </section>
          </div>
          <p className='text-[11px] text-muted-foreground'>
            {formatDateTime(data.site.createdAt, lang)} · {t('common.id')}: <bdi dir='ltr'>{data.site.id}</bdi>
          </p>
        </>
      ) : null}
    </div>
  )
}
