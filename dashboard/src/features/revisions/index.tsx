import { Link } from '@tanstack/react-router'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { usePageRevisions, useSiteDetail } from '@/hooks/use-api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'

/**
 * Revisions. The server reports a window summary per website (`GET /api/admin/sites/:id`) and a
 * row list per page (`GET /api/v1/websites/:id/pages/:pid/revisions`); both are shown as they
 * arrive. When a page id is in the URL, that page's rows are listed.
 */
export function RevisionsFeature({ siteId, pageId }: { siteId: string | null; pageId: string | null }) {
  const { lang, t } = useI18n()
  const { site } = useSiteContext()
  const detail = useSiteDetail(siteId)
  const pageRevisions = usePageRevisions(siteId, pageId)

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('rev.title')}
        description={t('rev.subtitle')}
        actions={
          <span className='text-xs text-muted-foreground'>
            {site?.name || (siteId ? siteId : t('set.noSite'))}
          </span>
        }
      />

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={t('pages.selectSiteBody')} />
      ) : detail.error ? (
        <ErrorPanel error={detail.error} onRetry={() => void detail.refetch()} />
      ) : detail.isLoading ? (
        <LoadingPanel rows={3} />
      ) : detail.data ? (
        <section className='grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3'>
          <div>
            <p className='text-xs text-muted-foreground'>{t('common.updated')}</p>
            <p className='text-lg font-semibold tabular-nums'>
              {formatNumber(detail.data.revisions.recent, lang)}
            </p>
          </div>
          <div>
            <p className='text-xs text-muted-foreground'>{t('rev.version')}</p>
            <p className='text-lg font-semibold tabular-nums'>
              {formatNumber(detail.data.revisions.total, lang)}
            </p>
          </div>
          <div>
            <p className='text-xs text-muted-foreground'>{t('common.pages')}</p>
            <p className='text-lg font-semibold tabular-nums'>
              {formatNumber(detail.data.revisions.scannedPages ?? null, lang)}
            </p>
          </div>
          <p className='text-[11px] text-muted-foreground sm:col-span-3'>
            {formatNumber(detail.data.revisions.windowDays, lang)} {t('common.days')}
            {detail.data.revisions.windowApplied ? '' : ' · ' + t('status.stale')}
          </p>
        </section>
      ) : null}

      <section className='overflow-hidden rounded-xl border bg-card'>
        <header className='flex items-center justify-between border-b px-4 py-3'>
          <h2 className='text-sm font-semibold'>
            {pageId ? t('rev.pageRevisions') : t('rev.none')}
          </h2>
          {pageId ? (
            <Link
              to='/pages/$pageId'
              params={{ pageId }}
              search={{ site: siteId || undefined }}
              className='text-xs font-medium text-primary hover:underline'
            >
              {t('nav.pages')}
            </Link>
          ) : null}
        </header>
        {!pageId ? (
          <EmptyPanel title={t('rev.none')} body={t('rev.noneBody')} />
        ) : pageRevisions.error ? (
          <div className='p-4'>
            <ErrorPanel error={pageRevisions.error} onRetry={() => void pageRevisions.refetch()} />
          </div>
        ) : pageRevisions.isLoading ? (
          <div className='p-4'>
            <LoadingPanel rows={3} />
          </div>
        ) : (pageRevisions.data?.rows || []).length === 0 ? (
          <EmptyPanel title={t('rev.none')} body={t('rev.noneBody')} />
        ) : (
          <div className='overflow-x-auto'>
            <table className='w-full min-w-[560px] text-sm'>
              <thead className='bg-muted/40 text-xs text-muted-foreground'>
                <tr>
                  <th className='px-4 py-2 text-start font-medium'>{t('common.id')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('rev.at')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('rev.version')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('rev.actor')}</th>
                </tr>
              </thead>
              <tbody>
                {(pageRevisions.data?.rows || []).map((row, index) => (
                  <tr key={String(row.id || index)} className='border-t'>
                    <td className='px-4 py-2 font-mono text-xs'>
                      <bdi dir='ltr'>{String(row.id || '—')}</bdi>
                    </td>
                    <td className='whitespace-nowrap px-4 py-2 text-xs text-muted-foreground'>
                      {row.at ? formatDateTime(row.at, lang) : '—'}
                    </td>
                    <td className='px-4 py-2 tabular-nums'>
                      {row.fromVersion ?? '—'} → {row.toVersion ?? '—'}
                    </td>
                    <td className='max-w-40 truncate px-4 py-2 text-xs'>
                      <bdi dir='ltr'>{String(row.actor || '—')}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
