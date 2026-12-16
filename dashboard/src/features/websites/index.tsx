import { Link } from '@tanstack/react-router'
import { Database } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { formatDate, formatNumber } from '@/lib/format'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { SiteStatusBadge } from '@/components/status-badge'

/**
 * Website inventory. Rows are the server's own `summariseSite` output — page counts, aggregate
 * scores and derived status — read from GET /api/admin/sites and scoped to the caller's orgs.
 */
export function WebsitesFeature() {
  const { lang, t } = useI18n()
  const { sites, isLoading, failure, refetch, generatedAt, total } = useSiteContext()

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('sites.title')}
        description={t('sites.subtitle')}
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
        <LoadingPanel rows={5} />
      ) : sites.length === 0 ? (
        <EmptyPanel title={t('sites.empty')} body={t('shell.noSitesBody')} />
      ) : (
        <section className='overflow-hidden rounded-xl border bg-card'>
          <div className='overflow-x-auto'>
            <table className='w-full min-w-[720px] text-sm'>
              <thead className='bg-muted/40 text-xs text-muted-foreground'>
                <tr>
                  <th className='px-4 py-2 text-start font-medium'>{t('sites.name')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('sites.baseUrl')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('sites.status')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('common.pages')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('sites.seo')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('sites.readability')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('sites.lastAnalysed')}</th>
                  <th className='px-4 py-2' />
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id} className='border-t'>
                    <td className='max-w-52 px-4 py-2.5'>
                      <span className='truncate font-medium'>{site.name}</span>
                    </td>
                    <td className='max-w-64 px-4 py-2.5 text-xs text-muted-foreground'>
                      <bdi dir='ltr'>{site.baseUrl || '—'}</bdi>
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
                    <td className='px-4 py-2.5 tabular-nums'>
                      {site.scores.readability === null ? '—' : formatNumber(site.scores.readability, lang)}
                    </td>
                    <td className='whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground'>
                      {site.lastAnalysedAt ? formatDate(site.lastAnalysedAt, lang) : t('common.never')}
                    </td>
                    <td className='px-4 py-2.5 text-end'>
                      <Link
                        to='/websites/$siteId'
                        params={{ siteId: site.id }}
                        className='text-xs font-medium text-primary hover:underline'
                      >
                        {t('common.open')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className='flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-[11px] text-muted-foreground'>
            <span>
              {formatNumber(sites.length, lang)} / {formatNumber(total, lang)} {t('common.of')}
            </span>
            <span>
              {t('dash.generatedAt')}: <bdi dir='ltr'>{generatedAt || '—'}</bdi>
            </span>
          </footer>
        </section>
      )}
    </div>
  )
}
