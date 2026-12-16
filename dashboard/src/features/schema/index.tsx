import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Braces, Database, Info, ShieldAlert } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { fetchTechnical } from '@/features/technical/api'
import { useTechT } from '@/features/technical/messages'

/**
 * Schema — the JSON-LD that is actually stored on the page records.
 *
 * The `jsonLd` field comes from the adapter route, which runs the engine's own validator
 * (`packages/youst-core/src/lib/schema-validate.mjs → validateLd`) over the block stored on each
 * record. Types and missing properties are the validator's output, not a re-implementation.
 *
 * Generation is NOT shown: this build has no schema-generation endpoint for stored pages, and the
 * card at the bottom says exactly that instead of rendering a made-up preview.
 */
export function SchemaFeature() {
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

  const rows = query.data?.rows ?? []
  const withBlock = rows.filter((row) => row.jsonLd.stored)
  const types = Array.from(
    new Set(withBlock.flatMap((row) => (row.jsonLd.stored ? row.jsonLd.types : [])))
  ).sort()
  const withIssues = withBlock.filter((row) => (row.jsonLd.stored ? row.jsonLd.issues.length > 0 : false))

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={tt('schema.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {tt('schema.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{tt('schema.endpoint')}</bdi>
            </span>
          </span>
        }
      />

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={tt('tech.sitesNone')} />
      ) : query.error ? (
        <ErrorPanel error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <LoadingPanel rows={5} />
      ) : (
        <>
          <div className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
            <StatCard label={tt('schema.pages')} value={formatNumber(rows.length, lang)} hint={site?.name} />
            <StatCard
              label={tt('schema.withBlock')}
              value={formatNumber(withBlock.length, lang)}
              hint={tt('tech.filtered', {
                n: formatNumber(withBlock.length, lang),
                total: formatNumber(rows.length, lang),
              })}
            />
            <StatCard label={tt('schema.types')} value={formatNumber(types.length, lang)} />
            <StatCard
              label={tt('schema.withIssues')}
              value={formatNumber(withIssues.length, lang)}
              hint={withIssues.length ? tt('schema.issues') : tt('schema.valid')}
            />
          </div>

          {rows.length === 0 ? (
            <EmptyPanel title={tt('schema.noPages')} body={tt('schema.noPagesBody')} />
          ) : withBlock.length === 0 ? (
            <EmptyPanel title={tt('schema.empty')} body={tt('schema.emptyBody')} />
          ) : (
            <section className='overflow-hidden rounded-xl border bg-card'>
              <div className='overflow-x-auto'>
                <table className='w-full min-w-[720px] text-sm'>
                  <thead className='bg-muted/40 text-xs text-muted-foreground'>
                    <tr>
                      <th className='px-3 py-2 text-start font-medium'>{tt('schema.page')}</th>
                      <th className='px-3 py-2 text-start font-medium'>{tt('schema.detected')}</th>
                      <th className='px-3 py-2 text-start font-medium'>{tt('schema.issues')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withBlock.map((row) => (
                      <tr key={row.id} className='border-t align-top'>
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
                        </td>
                        <td className='px-3 py-2'>
                          <span className='flex flex-wrap gap-1'>
                            {row.jsonLd.stored && row.jsonLd.types.length ? (
                              row.jsonLd.types.map((type) => (
                                <Badge key={type} variant='outline' className='text-[10px]'>
                                  <bdi dir='ltr'>{type}</bdi>
                                </Badge>
                              ))
                            ) : (
                              <span className='text-[11px] text-muted-foreground'>{tt('schema.noBlock')}</span>
                            )}
                          </span>
                        </td>
                        <td className='px-3 py-2 text-[11px]'>
                          {row.jsonLd.stored && row.jsonLd.issues.length ? (
                            <ul className='grid gap-1'>
                              {row.jsonLd.issues.map((issue, index) => (
                                <li key={issue.type + index} className='text-muted-foreground'>
                                  <bdi dir='ltr' className='font-mono'>
                                    {issue.type}
                                  </bdi>
                                  {': '}
                                  {issue.fatal
                                    ? tt('schema.parseIssue')
                                    : tt('schema.issue', { fields: issue.missing.join(', ') })}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className='text-muted-foreground'>{tt('schema.valid')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
                {tt('schema.typesNote')} · {tt('tech.filtered', { n: formatNumber(withBlock.length, lang), total: formatNumber(rows.length, lang) })}
              </footer>
            </section>
          )}

          <Card className='border-status-warning/40'>
            <CardHeader>
              <CardTitle className='flex items-center gap-2 text-sm'>
                <Braces className='size-4' aria-hidden='true' />
                {tt('schema.generation')}
              </CardTitle>
            </CardHeader>
            <CardContent className='grid gap-3 text-sm'>
              <p className='flex items-start gap-2 text-muted-foreground'>
                <ShieldAlert className='mt-0.5 size-4 shrink-0 text-status-warning' aria-hidden='true' />
                <span data-testid='schema-generation-note'>{tt('schema.generationOff')}</span>
              </p>
              <div className='rounded-lg border bg-muted/30 p-3 text-xs'>
                <p className='flex items-center gap-2 font-medium'>
                  <Info className='size-3.5' aria-hidden='true' />
                  {tt('schema.generationWhat')}
                </p>
                <p className='mt-1 text-muted-foreground'>{tt('schema.generationWhatBody')}</p>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
