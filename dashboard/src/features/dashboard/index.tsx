import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Database } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { formatDate, formatNumber } from '@/lib/format'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { SiteStatusBadge } from '@/components/status-badge'

/**
 * Dashboard. Every figure is a sum of the per-site aggregates the server already computes
 * (`GET /api/admin/sites`); nothing is charted, sampled or estimated. The response's own
 * `generatedAt` is shown so the reader knows how fresh it is.
 */
export function DashboardFeature() {
  const { lang, t } = useI18n()
  const { sites, isLoading, failure, refetch, generatedAt } = useSiteContext()

  const total = sites.reduce((n, s) => n + s.pages.total, 0)
  const analysed = sites.reduce((n, s) => n + s.pages.analysed, 0)
  const bad = sites.reduce((n, s) => n + s.issues.bad, 0)

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('dash.title')}
        description={t('dash.subtitle')}
        actions={
          <span className='inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-muted-foreground'>
            <Database className='size-3' aria-hidden='true' />
            <bdi dir='ltr'>GET /api/admin/sites</bdi>
          </span>
        }
      />

      {failure ? (
        <ErrorPanel error={failure} onRetry={refetch} />
      ) : isLoading ? (
        <LoadingPanel rows={4} />
      ) : sites.length === 0 ? (
        <EmptyPanel title={t('dash.empty')} body={t('dash.emptyBody')} />
      ) : (
        <>
          <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
            <StatCard label={t('dash.sites')} value={formatNumber(sites.length, lang)} />
            <StatCard
              label={t('dash.pagesTotal')}
              value={formatNumber(total, lang)}
              hint={t('pages.endpointNote')}
            />
            <StatCard
              label={t('dash.analysed')}
              value={formatNumber(analysed, lang)}
              hint={`${formatNumber(total - analysed, lang)} ${t('common.unanalysed')}`}
            />
            <StatCard label={t('dash.findings')} value={formatNumber(bad, lang)} hint={t('assessment.bad')} />
          </div>

          <section className='overflow-hidden rounded-xl border bg-card'>
            <header className='border-b px-4 py-3'>
              <h2 className='text-sm font-semibold'>{t('dash.sitesTable')}</h2>
            </header>
            <div className='overflow-x-auto'>
              <table className='w-full min-w-[640px] text-sm'>
                <thead className='bg-muted/40 text-xs text-muted-foreground'>
                  <tr>
                    <th className='px-4 py-2 text-start font-medium'>{t('sites.name')}</th>
                    <th className='px-4 py-2 text-start font-medium'>{t('sites.status')}</th>
                    <th className='px-4 py-2 text-start font-medium'>{t('common.pages')}</th>
                    <th className='px-4 py-2 text-start font-medium'>{t('common.seoScore')}</th>
                    <th className='px-4 py-2 text-start font-medium'>{t('common.lastAnalysed')}</th>
                    <th className='px-4 py-2' />
                  </tr>
                </thead>
                <tbody>
                  {sites.map((site) => (
                    <tr key={site.id} className='border-t align-middle'>
                      <td className='max-w-64 px-4 py-2.5'>
                        <div className='grid gap-0.5'>
                          <span className='truncate font-medium'>{site.name}</span>
                          <span className='truncate text-xs text-muted-foreground'>
                            <bdi dir='ltr'>{site.baseUrl || site.id}</bdi>
                          </span>
                        </div>
                      </td>
                      <td className='px-4 py-2.5'>
                        <SiteStatusBadge status={site.status} />
                      </td>
                      <td className='px-4 py-2.5 tabular-nums'>
                        {formatNumber(site.pages.analysed, lang)} / {formatNumber(site.pages.total, lang)}
                      </td>
                      <td className='px-4 py-2.5 tabular-nums'>
                        {site.scores.seo === null ? '—' : formatNumber(site.scores.seo, lang)}
                      </td>
                      <td className='whitespace-nowrap px-4 py-2.5 text-muted-foreground'>
                        {site.lastAnalysedAt ? formatDate(site.lastAnalysedAt, lang) : t('common.never')}
                      </td>
                      <td className='px-4 py-2.5 text-end'>
                        <Link
                          to='/websites/$siteId'
                          params={{ siteId: site.id }}
                          className='inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline'
                        >
                          {t('dash.openSite')}
                          <ArrowUpRight className='size-3 rtl:rotate-90' />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
              {t('dash.generatedAt')}: {generatedAt ? formatDate(generatedAt, lang) : '—'} ·{' '}
              <bdi dir='ltr'>{generatedAt || '—'}</bdi>
            </footer>
          </section>
        </>
      )}
    </div>
  )
}
