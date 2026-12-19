import { Link } from '@tanstack/react-router'
import { ChevronDown, FileCode2, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { usePageRevisions, useSiteDetail } from '@/hooks/use-api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { post, toApiFailure } from '@/lib/api'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'

/**
 * Revisions. The server reports a window summary per website (`GET /api/admin/sites/:id`) and a
 * row list per page (`GET /api/v1/websites/:id/pages/:pid/revisions`); both are shown as they
 * arrive. When a page id is in the URL, that page's rows are listed.
 *
 * The empty message used to appear twice in the same viewport: once as the section heading, again
 * as the panel inside it, with no way forward. It now appears once, with one action that takes the
 * reader to a page — and the heading is only rendered when there is a page whose revisions are
 * being listed.
 *
 * Endpoint paths and raw identifiers are not part of reading this screen, so they live in a native
 * `<details>` disclosure that is closed by default: no state, no query, nothing to load. What
 * remains on the surface is the server's own counts and the rows.
 */
export function RevisionsFeature({ siteId, pageId }: { siteId: string | null; pageId: string | null }) {
  const { lang, t } = useI18n()
  const { site } = useSiteContext()
  const detail = useSiteDetail(siteId)
  const pageRevisions = usePageRevisions(siteId, pageId)
  const rows = pageRevisions.data?.rows || []
  const queryClient = useQueryClient()
  const [restoring, setRestoring] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null)

  // A file publication records the bytes it replaced (`publish.backup`) and the file it wrote
  // (`publish.file`). Restoring is a separate server call from a record rollback: rollback moves
  // the stored record, `content/restore` puts those bytes back on disk — the revision screen must
  // offer the file restore, or the operator is left with a record that disagrees with the file.
  async function restoreFile(row: (typeof rows)[number]) {
    const file = String(row.publish?.file || '')
    const id = String(row.id || '')
    if (!file || !id || !pageId) return
    setRestoring(id)
    setOutcome(null)
    try {
      await post('/v1/pages/' + encodeURIComponent(pageId) + '/content/restore', {
        revision: id,
        target: { file },
      })
      setOutcome({ ok: true, text: t('rev.restored') })
      await queryClient.invalidateQueries()
    } catch (error) {
      setOutcome({ ok: false, text: t('rev.restoreFailed') + ' ' + toApiFailure(error).message })
    } finally {
      setRestoring(null)
    }
  }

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
        <section className='grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3' data-testid='revisions-summary'>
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

      {!siteId ? null : !pageId ? (
        <div data-testid='revisions-empty'>
          <EmptyPanel
            title={t('rev.none')}
            body={t('rev.noneBody')}
            action={
              <Link
                to='/pages'
                search={{ site: siteId || undefined }}
                className='inline-flex items-center rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent'
                data-testid='revisions-empty-action'
              >
                {t('rev.emptyAction')}
              </Link>
            }
          />
        </div>
      ) : (
        <section className='overflow-hidden rounded-xl border bg-card'>
          <header className='flex items-center justify-between border-b px-4 py-3'>
            <h2 className='text-sm font-semibold'>{t('rev.pageRevisions')}</h2>
            <Link
              to='/pages/$pageId'
              params={{ pageId }}
              search={{ site: siteId || undefined }}
              className='text-xs font-medium text-primary hover:underline'
            >
              {t('nav.pages')}
            </Link>
          </header>
          {pageRevisions.error ? (
            <div className='p-4'>
              <ErrorPanel error={pageRevisions.error} onRetry={() => void pageRevisions.refetch()} />
            </div>
          ) : pageRevisions.isLoading ? (
            <div className='p-4'>
              <LoadingPanel rows={3} />
            </div>
          ) : rows.length === 0 ? (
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
                    <th className='px-4 py-2 text-start font-medium'>{t('rev.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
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
                      <td className='px-4 py-2 text-xs'>
                        {row.publish?.file ? (
                          <button
                            type='button'
                            className='inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50'
                            disabled={restoring !== null}
                            onClick={() => void restoreFile(row)}
                            data-testid='revision-restore-file'
                            title={t('rev.publishRevision')}
                          >
                            <RotateCcw className='size-3.5' aria-hidden='true' />
                            {restoring === String(row.id) ? '…' : t('rev.restoreFile')}
                          </button>
                        ) : (
                          <span className='text-muted-foreground'>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {outcome ? (
                <p
                  role='status'
                  data-testid='revision-restore-outcome'
                  className={
                    'border-t px-4 py-2 text-xs ' +
                    (outcome.ok ? 'text-status-good-foreground' : 'text-destructive')
                  }
                >
                  {outcome.text}
                </p>
              ) : null}
            </div>
          )}
        </section>
      )}

      <details className='rounded-xl border bg-card/60' data-testid='revisions-diagnostics'>
        <summary className='flex cursor-pointer items-center gap-2 px-4 py-3 text-xs font-medium text-muted-foreground'>
          <FileCode2 className='size-3.5' aria-hidden='true' />
          {t('rev.diagnostics')}
          <ChevronDown className='ms-auto size-3.5' aria-hidden='true' />
        </summary>
        <div className='grid gap-2 border-t px-4 py-3 text-[11px] text-muted-foreground'>
          <p>{t('rev.diagBody')}</p>
          <dl className='grid gap-1 sm:grid-cols-[max-content_1fr] sm:gap-x-3'>
            <dt className='font-medium'>{t('rev.page')}</dt>
            <dd className='font-mono'>
              <bdi dir='ltr'>{pageId || '—'}</bdi>
            </dd>
            <dt className='font-medium'>GET</dt>
            <dd className='font-mono'>
              <bdi dir='ltr'>/api/v1/websites/{siteId || ':id'}/pages/{pageId || ':pageId'}/revisions</bdi>
            </dd>
            <dt className='font-medium'>GET</dt>
            <dd className='font-mono'>
              <bdi dir='ltr'>/api/admin/sites/{siteId || ':id'}</bdi>
            </dd>
            <dt className='font-medium'>{t('common.rows')}</dt>
            <dd className='font-mono'>
              <bdi dir='ltr'>{String(rows.length)}</bdi>
            </dd>
          </dl>
        </div>
      </details>
    </div>
  )
}
