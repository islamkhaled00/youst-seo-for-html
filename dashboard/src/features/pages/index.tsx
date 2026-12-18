import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Database, PenLine, Search } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { usePages } from '@/hooks/use-api'
import { formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/**
 * Page list for one website, from GET /api/v1/websites/:id/pages.
 *
 * The endpoint has no text query, so the filter is applied to the rows actually returned. The
 * footer states how many rows were read so a filtered view is never mistaken for the whole site.
 *
 * Each row carries two destinations, deliberately different: the title opens the page record
 * (metadata, stored scores, revisions) and «تحرير» opens the Content Studio for that page. The
 * studio link is a row action rather than a second title link so a reader never has to guess
 * which of the two links is the editor; both are real routes, so neither depends on JS state.
 */
export function PagesFeature({ siteId }: { siteId: string | null }) {
  const { lang, t } = useI18n()
  const { site } = useSiteContext()
  const pages = usePages(siteId)
  const [query, setQuery] = useState('')

  const rows = pages.data?.rows || []
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((row) =>
      [row.title || '', row.url || '', row.id].join(' ').toLowerCase().includes(q)
    )
  }, [rows, query])

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('pages.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {t('pages.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>GET /api/v1/websites/:id/pages</bdi>
            </span>
          </span>
        }
      />

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={t('pages.selectSiteBody')} />
      ) : pages.error ? (
        <ErrorPanel error={pages.error} onRetry={() => void pages.refetch()} />
      ) : pages.isLoading ? (
        <LoadingPanel rows={6} />
      ) : rows.length === 0 ? (
        <EmptyPanel title={t('pages.empty')} body={site?.name} />
      ) : (
        <section className='overflow-hidden rounded-xl border bg-card'>
          <div className='flex flex-wrap items-center gap-2 border-b p-3'>
            <div className='relative flex-1 sm:max-w-xs'>
              <Search className='absolute inset-s-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' aria-hidden='true' />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('pages.search')}
                className='h-9 ps-8'
                data-testid='pages-filter'
                aria-label={t('pages.search')}
              />
            </div>
            <span className='text-xs text-muted-foreground'>
              {t('pages.filtered', {
                n: formatNumber(filtered.length, lang),
                total: formatNumber(rows.length, lang),
              })}
            </span>
          </div>
          {/* `relative` is load-bearing: the visually hidden column name in the header is
              `position: absolute`, and without a positioned ancestor it is laid out against the
              initial containing block — at the far end of a 700px table, which widened the whole
              document at 390px (measured: 705px instead of 390px). Pinning it to the scroll
              container keeps the hidden text clipped where it belongs. */}
          <div className='relative overflow-x-auto'>
            <table className='w-full min-w-[700px] text-sm'>
              <thead className='bg-muted/40 text-xs text-muted-foreground'>
                <tr>
                  <th className='px-4 py-2 text-start font-medium'>{t('pages.titleCol')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('pages.path')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('pages.version')}</th>
                  <th className='px-4 py-2 text-start font-medium'>{t('pages.state')}</th>
                  {/* The row action column has no visible heading: «تحرير» is repeated on every row
                      and a heading on it would be a label on a single repeated verb. Screen readers
                      still get the column name from this header. */}
                  <th className='w-0 px-2 py-2 text-end font-medium'>
                    <span className='sr-only'>{t('pages.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id} className='border-t'>
                    <td className='max-w-72 px-4 py-2'>
                      <Link
                        to='/pages/$pageId'
                        params={{ pageId: row.id }}
                        search={{ site: siteId || undefined }}
                        className='truncate hover:underline'
                        data-testid='page-row-link'
                      >
                        {row.title || t('page.title')}
                      </Link>
                    </td>
                    <td className='max-w-72 px-4 py-2 text-xs text-muted-foreground'>
                      <bdi dir='ltr'>{pathOf(row.url) || row.id}</bdi>
                    </td>
                    <td className='px-4 py-2 tabular-nums'>{row.version}</td>
                    <td className='px-4 py-2'>
                      {row.stale ? (
                        <Badge variant='outline' className='text-xs text-status-warning'>
                          {t('common.stale')}
                        </Badge>
                      ) : (
                        <Badge variant='outline' className='text-xs text-muted-foreground'>
                          {t('status.unknown')}
                        </Badge>
                      )}
                    </td>
                    {/* `py-0.5` + `h-7` keeps this cell (32px) shorter than the title cell (36px), so
                        adding the action does not raise the row: a table that grows a row the moment
                        an action appears is a layout shift, not a feature. */}
                    <td className='px-2 py-0.5 text-end'>
                      <Button variant='ghost' size='sm' className='h-7 gap-1.5 px-2 text-xs' asChild>
                        <Link
                          to='/studio/$siteId/$pageId'
                          params={{ siteId: siteId as string, pageId: row.id }}
                          aria-label={t('pages.editAria', { title: row.title || row.id })}
                          data-testid='page-row-edit'
                        >
                          <PenLine className='size-3.5' aria-hidden='true' />
                          <span>{t('pages.edit')}</span>
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
            {t('pages.endpointNote')} · {t('pages.count', { n: formatNumber(rows.length, lang) })}
            {pages.data && pages.data.total !== rows.length ? (
              <>
                {' · '}
                <bdi dir='ltr'>API total {formatNumber(pages.data.total, lang)}</bdi> (tenant-wide)
              </>
            ) : null}
          </footer>
        </section>
      )}
    </div>
  )
}
