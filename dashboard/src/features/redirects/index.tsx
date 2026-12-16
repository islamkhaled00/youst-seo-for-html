import { AlertTriangle, Database, Info, RefreshCw, ShieldAlert, Shuffle } from 'lucide-react'
import { useI18n } from '@/i18n'
import { formatNumber } from '@/lib/format'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { usePriorUrlInventory, useRedirectRoute } from './api'
import { useRedirectsT } from './messages'

/**
 * Redirects — the capability this product actually has, stated without a rule engine behind it.
 *
 * Three facts, in the order they matter:
 *
 *   1. `GET /api/v1/redirects` is a declared `501 NOT_IMPLEMENTED` stub in this build
 *      (server/api-v1.mjs, documented as unsupported in docs/API.md). This screen asks the route
 *      and quotes the answer — the status, the code and the server's own message — instead of
 *      drawing an empty rule table that would imply a store exists.
 *   2. The redirect logic that does exist (serve.mjs over a site's `_redirects` file, the store's
 *      `redirectSuggestions()`, the crawl report) is named exactly as it is, with why it is not
 *      reachable from a multi-site API route.
 *   3. The one redirect-relevant value that *is* stored — a page's own `historicalUrls` — is read
 *      from the two existing read endpoints and listed as prior URLs. It is not a rule, it is not
 *      presented as one, and no destination or status code is invented for it.
 */
export function RedirectsFeature({ siteId }: { siteId: string | null }) {
  const { t, lang } = useI18n()
  const rt = useRedirectsT()
  const route = useRedirectRoute()
  const inventory = usePriorUrlInventory(siteId)

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('nav.redirects')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {rt('redirects.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{rt('redirects.endpoint')}</bdi>
            </span>
          </span>
        }
        actions={
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              void route.refetch()
              void inventory.ledger.refetch()
            }}
            data-testid='redirects-recheck'
          >
            <RefreshCw className='size-3.5' aria-hidden='true' />
            {rt('redirects.recheck')}
          </Button>
        }
      />

      <RouteCard state={route.data} error={route.error} loading={route.isLoading} />

      <div className='grid gap-4 lg:grid-cols-2'>
        <ExistsCard />
        <NeedsCard />
      </div>

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={rt('redirects.sitesNone')} />
      ) : (
        <InventoryCard inventory={inventory} lang={lang} />
      )}
    </div>
  )
}

function RouteCard({
  state,
  error,
  loading,
}: {
  state: ReturnType<typeof useRedirectRoute>['data']
  error: unknown
  loading: boolean
}) {
  const rt = useRedirectsT()

  return (
    <Card className='border-dashed' data-testid='redirects-capability'>
      <CardHeader className='flex flex-row items-start gap-2'>
        <ShieldAlert className='mt-0.5 size-4 shrink-0 text-status-warning' aria-hidden='true' />
        <div className='min-w-0'>
          <CardTitle className='flex flex-wrap items-center gap-2 text-sm'>
            {rt('redirects.routeTitle')}
            {state?.state === 'not_implemented' ? (
              <Badge variant='outline' className='text-[11px] text-status-warning'>
                <bdi dir='ltr'>501 {state.code}</bdi>
              </Badge>
            ) : null}
            {state?.state === 'answered' ? (
              <Badge variant='outline' className='text-[11px]'>
                <bdi dir='ltr'>HTTP {state.status}</bdi>
              </Badge>
            ) : null}
          </CardTitle>
          <p className='mt-1 text-xs font-medium text-status-warning'>{rt('redirects.notImplemented')}</p>
        </div>
      </CardHeader>
      <CardContent className='grid gap-2 text-sm'>
        {error ? (
          <ErrorPanel error={error} />
        ) : loading || !state ? (
          <LoadingPanel rows={2} label={rt('redirects.loading')} />
        ) : state.state === 'not_implemented' ? (
          <>
            <p className='text-xs text-muted-foreground'>{rt('redirects.notImplementedBody')}</p>
            <dl className='grid gap-1 text-xs'>
              <div className='flex flex-wrap items-baseline justify-between gap-2 border-t pt-1'>
                <dt className='text-muted-foreground'>{rt('redirects.routeAnswer', { status: state.status, code: state.code })}</dt>
                <dd className='font-mono text-[11px]' dir='ltr'>
                  {state.message}
                </dd>
              </div>
              {state.requestId ? (
                <div className='flex flex-wrap items-baseline justify-between gap-2'>
                  <dt className='text-muted-foreground'>{rt('redirects.requestId')}</dt>
                  <dd className='font-mono text-[11px] text-muted-foreground' dir='ltr'>
                    {state.requestId}
                  </dd>
                </div>
              ) : null}
            </dl>
          </>
        ) : state.state === 'answered' ? (
          <p className='flex items-start gap-2 rounded-lg border p-2 text-xs text-muted-foreground'>
            <Info className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
            <span>{rt('redirects.answered', { status: state.status })}</span>
          </p>
        ) : (
          <div className='grid gap-2'>
            <p className='flex items-start gap-2 rounded-lg border border-status-bad/40 p-2 text-xs text-status-bad'>
              <AlertTriangle className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
              <span>{rt('redirects.refused')}</span>
            </p>
            <ErrorPanel error={state.failure} />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** What exists, named file by file, with the reason it is not readable from this API. */
function ExistsCard() {
  const rt = useRedirectsT()
  const lines = [
    rt('redirects.existsSingleSite'),
    rt('redirects.existsSuggestions'),
    rt('redirects.existsCrawl'),
    rt('redirects.existsPermissions'),
  ]
  return (
    <Card data-testid='redirects-exists'>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-sm'>
          <Shuffle className='size-4 text-brand-teal' aria-hidden='true' />
          {rt('redirects.existsTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className='grid gap-2'>
          {lines.map((line) => (
            <li key={line} className='text-xs text-muted-foreground'>
              • {line}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** What a rule store would have to add before this screen could write anything. */
function NeedsCard() {
  const rt = useRedirectsT()
  const lines = [
    rt('redirects.missingRoute'),
    rt('redirects.missingStore'),
    rt('redirects.missingApply'),
    rt('redirects.missingValidation'),
  ]
  return (
    <Card data-testid='redirects-needs'>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-sm'>
          <AlertTriangle className='size-4 text-status-warning' aria-hidden='true' />
          {rt('redirects.missingTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className='grid gap-2'>
        <ul className='grid gap-2'>
          {lines.map((line) => (
            <li key={line} className='text-xs text-muted-foreground'>
              • {line}
            </li>
          ))}
        </ul>
        <p className='text-[11px] text-muted-foreground'>{rt('redirects.definitionNote')}</p>
      </CardContent>
    </Card>
  )
}

function InventoryCard({
  inventory,
  lang,
}: {
  inventory: ReturnType<typeof usePriorUrlInventory>
  lang: 'ar' | 'en'
}) {
  const rt = useRedirectsT()
  const { ledger, rows } = inventory

  return (
    <Card data-testid='redirects-prior-urls'>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-sm'>
          <Database className='size-4' aria-hidden='true' />
          {rt('redirects.inventoryTitle')}
        </CardTitle>
        <p className='max-w-3xl text-xs text-muted-foreground'>{rt('redirects.inventoryBody')}</p>
      </CardHeader>
      <CardContent className='grid gap-3 text-sm'>
        {ledger.error ? (
          <div className='grid gap-2'>
            <p className='text-xs text-status-warning'>{rt('redirects.ledgerFailed')}</p>
            <ErrorPanel error={ledger.error} onRetry={() => void ledger.refetch()} />
          </div>
        ) : ledger.isLoading || !ledger.data ? (
          <LoadingPanel rows={3} label={rt('redirects.loading')} />
        ) : (
          <>
            <div className='grid gap-3 sm:grid-cols-3'>
              <StatCard
                label={rt('redirects.pagesRead')}
                value={formatNumber(inventory.pagesRead, lang)}
                hint={rt('redirects.pagesReadHint')}
              />
              <StatCard
                label={rt('redirects.pagesWithHistory')}
                value={formatNumber(inventory.pagesWithHistory, lang)}
                hint={rt('redirects.pagesWithHistoryHint')}
              />
              <StatCard
                label={rt('redirects.priorUrls')}
                value={formatNumber(inventory.totalPriorUrls, lang)}
                hint={rt('redirects.priorUrlsHint')}
              />
            </div>

            {inventory.pagesWithHistory === 0 ? (
              <div className='rounded-lg border border-dashed p-4 text-center' data-testid='redirects-empty'>
                <p className='text-sm font-medium'>{rt('redirects.empty')}</p>
                <p className='mx-auto mt-1 max-w-xl text-xs text-muted-foreground'>
                  {rt('redirects.emptyBody')}
                </p>
              </div>
            ) : (
              <div className='overflow-x-auto'>
                <table className='w-full min-w-[520px] text-sm'>
                  <thead className='bg-muted/40 text-xs text-muted-foreground'>
                    <tr>
                      <th className='px-3 py-2 text-start font-medium'>{rt('redirects.page')}</th>
                      <th className='px-3 py-2 text-start font-medium'>{rt('redirects.kept')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id} className='border-t align-top'>
                        <td className='px-3 py-2'>
                          <bdi dir='ltr' className='block font-mono text-[11px]'>
                            {row.url || '—'}
                          </bdi>
                          {row.title ? (
                            <span className='block truncate text-[11px] text-muted-foreground'>{row.title}</span>
                          ) : null}
                        </td>
                        <td className='px-3 py-2'>
                          {row.failed ? (
                            <span className='text-[11px] text-status-bad'>{rt('redirects.openFailed')}</span>
                          ) : row.urls === null ? (
                            <span className='text-[11px] text-muted-foreground'>{rt('redirects.loadingRecords')}</span>
                          ) : row.urls.length === 0 ? (
                            <span className='text-[11px] text-muted-foreground'>
                              {rt('redirects.none')} · {formatNumber(row.kept, lang)}
                            </span>
                          ) : (
                            <ul className='grid gap-0.5'>
                              {row.urls.map((url) => (
                                <li key={url}>
                                  <bdi dir='ltr' className='font-mono text-[11px]'>
                                    {url}
                                  </bdi>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {inventory.notFetched > 0 ? (
              <p className='text-[11px] text-muted-foreground'>
                {rt('redirects.capNote', {
                  n: formatNumber(inventory.cap, lang),
                  rest: formatNumber(inventory.notFetched, lang),
                })}
              </p>
            ) : null}
          </>
        )}

        <p className='text-[11px] text-muted-foreground'>
          {rt('redirects.source')}:{' '}
          <bdi dir='ltr' className='font-mono'>
            GET /api/v1/redirects · GET /api/v1/websites/:id/links · GET /api/v1/websites/:id/pages/:pid
          </bdi>
        </p>
        {inventory.loading ? <span className='sr-only'>{rt('redirects.loadingRecords')}</span> : null}
      </CardContent>
    </Card>
  )
}
