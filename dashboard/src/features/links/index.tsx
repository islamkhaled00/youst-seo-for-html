import { Database, Link2, ShieldAlert } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import type { MessageKey } from '@/i18n/messages'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { ContentStateBadge } from '@/features/content/state-badge'
import { useLinkLedger } from '@/features/content/data'
import type { CanonicalStatus, LinkPage } from '@/features/content/types'

/**
 * Internal Links, from `GET /api/v1/websites/:id/links`.
 *
 * What the stored records genuinely answer: where each page's canonical points, and what each
 * page declares as its language alternates (hreflang), validated by the product's own validator.
 *
 * What they cannot answer is the internal link graph — outbound/inbound counts, orphans, broken
 * internal targets — because a stored record keeps no anchors. That is said once, in the panel
 * below, with what would make it computable. No column is filled with a zero to stand in for it.
 */
export function LinksFeature({ siteId }: { siteId: string | null }) {
  const { lang, t } = useI18n()
  const { site } = useSiteContext()
  const ledger = useLinkLedger(siteId)
  const data = ledger.data

  if (!siteId) {
    return (
      <div className='grid gap-5'>
        <PageHeader title={t('nav.links')} description={t('links.subtitle')} />
        <EmptyPanel title={t('ci.selectSite')} body={t('ci.selectSiteBody')} />
      </div>
    )
  }

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('nav.links')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {t('links.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>GET /api/v1/websites/:id/links</bdi>
            </span>
          </span>
        }
      />

      {ledger.error ? (
        <ErrorPanel error={ledger.error} onRetry={() => void ledger.refetch()} />
      ) : ledger.isLoading || !data ? (
        <LoadingPanel rows={5} label={t('shell.loading')} />
      ) : data.summary.pages === 0 ? (
        <EmptyPanel title={t('links.empty')} body={site?.name} />
      ) : (
        <>
          <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
            <StatCard
              label={t('common.pages')}
              value={formatNumber(data.summary.pages, lang)}
              hint={data.source.siteHost ? t('links.hostHint', { host: data.source.siteHost }) : t('links.noHost')}
            />
            <StatCard
              label={t('links.canonicalIn')}
              value={formatNumber(data.summary.canonical.inInventory + data.summary.canonical.self, lang)}
              hint={t('links.canonicalHint', {
                outside: formatNumber(data.summary.canonical.outsideInventory, lang),
                external: formatNumber(data.summary.canonical.external, lang),
                missing: formatNumber(data.summary.canonical.missing, lang),
              })}
            />
            <StatCard
              label={t('links.hreflangPages')}
              value={formatNumber(data.summary.hreflang.pagesWithAlternates, lang)}
              hint={t('links.hreflangHint', { n: formatNumber(data.summary.hreflang.entries, lang) })}
            />
            <StatCard
              label={t('links.hreflangProblems')}
              value={formatNumber(data.summary.hreflang.problems, lang)}
              hint={t('links.hreflangProblemsHint')}
            />
          </div>

          <section className='rounded-xl border border-dashed bg-card' data-testid='links-graph'>
            <header className='flex items-start gap-2 border-b px-4 py-3'>
              <ShieldAlert className='mt-0.5 size-4 shrink-0 text-status-warning' aria-hidden='true' />
              <div className='min-w-0'>
                <h2 className='flex flex-wrap items-center gap-2 text-sm font-semibold'>
                  {t('links.graphTitle')}
                  <ContentStateBadge state={data.graph.state} />
                </h2>
                <p className='mt-1 max-w-3xl text-xs text-muted-foreground'>{data.graph.reason}</p>
              </div>
            </header>
            <div className='grid gap-3 p-4 md:grid-cols-2'>
              <div>
                <h3 className='text-xs font-semibold'>{t('links.graphNeeds')}</h3>
                <ul className='mt-1 grid gap-1'>
                  {data.graph.needs.map((need) => (
                    <li key={need} className='text-[11px] text-muted-foreground'>
                      • {need}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className='text-xs font-semibold'>{t('links.graphMetrics')}</h3>
                <ul className='mt-1 flex flex-wrap gap-1'>
                  {data.graph.metrics.map((metric) => (
                    <li key={metric}>
                      <Badge variant='outline' className='text-[10px] font-normal text-muted-foreground'>
                        {t(('links.metric.' + metric) as MessageKey)}
                      </Badge>
                    </li>
                  ))}
                </ul>
                <p className='mt-2 text-[11px] text-muted-foreground'>{t('links.graphNote')}</p>
              </div>
            </div>
            <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
              {t('links.storedVerdicts', {
                analysed: formatNumber(data.summary.storedLinkVerdicts.analysed, lang),
                needsSite: formatNumber(data.summary.storedLinkVerdicts.needsSite, lang),
                unanalysed: formatNumber(data.summary.storedLinkVerdicts.unanalysed, lang),
              })}
            </footer>
          </section>

          <section className='overflow-hidden rounded-xl border bg-card' data-testid='links-pages'>
            <header className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3'>
              <div>
                <h2 className='text-sm font-semibold'>{t('links.perPage')}</h2>
                <p className='mt-1 text-[11px] text-muted-foreground'>{t('links.perPageHint')}</p>
              </div>
              <span className='text-[11px] text-muted-foreground'>
                {formatNumber(data.pages.length, lang)}
              </span>
            </header>
            <div className='overflow-x-auto'>
              <table className='w-full min-w-[860px] text-sm'>
                <thead className='bg-muted/40 text-xs text-muted-foreground'>
                  <tr>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.page')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('links.canonical')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('links.previousUrls')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('links.hreflang')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('links.problems')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('links.storedVerdict')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages.map((page) => (
                    <tr key={page.id} className='border-t align-top'>
                      <td className='max-w-64 px-3 py-2'>
                        <span className='block truncate'>{page.title || page.url}</span>
                        <bdi dir='ltr' className='block truncate text-[11px] text-muted-foreground'>
                          {pathOf(page.url) || page.url}
                        </bdi>
                      </td>
                      <td className='max-w-64 px-3 py-2'>
                        <CanonicalCell page={page} />
                      </td>
                      <td className='px-3 py-2 tabular-nums'>{formatNumber(page.previousUrls, lang)}</td>
                      <td className='px-3 py-2 tabular-nums'>{formatNumber(page.hreflang.entries, lang)}</td>
                      <td className='px-3 py-2'>
                        {page.hreflang.problems.length ? (
                          <span className='flex flex-col gap-0.5'>
                            {page.hreflang.problems.map((id) => (
                              <bdi key={id} dir='ltr' className='font-mono text-[11px] text-status-warning'>
                                {id}
                              </bdi>
                            ))}
                          </span>
                        ) : (
                          <span className='text-muted-foreground'>—</span>
                        )}
                      </td>
                      <td className='max-w-72 px-3 py-2'>
                        {page.stored ? (
                          <span className='flex flex-col items-start gap-1'>
                            <ContentStateBadge state={page.stored.state || 'not_applicable'} />
                            <span className='text-[11px] text-muted-foreground'>{page.stored.text}</span>
                          </span>
                        ) : (
                          <span className='flex flex-col items-start gap-1'>
                            <ContentStateBadge state='not_applicable' />
                            <span className='text-[11px] text-muted-foreground'>{t('links.unanalysed')}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
              {t('links.sourceNote')}
              {data.source.truncated ? ' · ' + t('ci.truncated', { n: formatNumber(data.source.pages, lang) }) : null}
            </footer>
          </section>

          <HreflangPanel pages={data.pages} />
        </>
      )}
    </div>
  )
}

const CANONICAL_KEY: Record<CanonicalStatus, MessageKey> = {
  missing: 'links.statusMissing',
  self: 'links.statusSelf',
  in_inventory: 'links.statusIn',
  outside_inventory: 'links.statusOutside',
  external: 'links.statusExternal',
  invalid: 'links.statusInvalid',
}

const CANONICAL_CLASS: Record<CanonicalStatus, string> = {
  missing: 'text-muted-foreground border-border',
  self: 'text-muted-foreground border-border',
  in_inventory: 'text-status-good border-status-good/40',
  outside_inventory: 'text-status-bad border-status-bad/40',
  external: 'text-status-warning border-status-warning/40',
  invalid: 'text-status-bad border-status-bad/40',
}

function CanonicalCell({ page }: { page: LinkPage }) {
  const { t } = useI18n()
  return (
    <span className='flex flex-col items-start gap-1'>
      {page.canonical ? (
        <bdi dir='ltr' className='w-full truncate text-[11px] text-muted-foreground'>
          {page.canonical}
        </bdi>
      ) : (
        <span className='text-[11px] text-muted-foreground'>—</span>
      )}
      <span
        className={
          'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ' +
          (CANONICAL_CLASS[page.canonicalStatus] || 'text-muted-foreground border-border')
        }
      >
        {t(CANONICAL_KEY[page.canonicalStatus] || 'links.statusMissing')}
      </span>
    </span>
  )
}

/** The validator's rows for every page that declares alternates — its own sentences, kept. */
function HreflangPanel({ pages }: { pages: LinkPage[] }) {
  const { t } = useI18n()
  const withAlternates = pages.filter((p) => p.hreflang.entries > 0)
  return (
    <section className='overflow-hidden rounded-xl border bg-card' data-testid='links-hreflang'>
      <header className='flex items-start gap-2 border-b px-4 py-3'>
        <Link2 className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
        <div>
          <h2 className='text-sm font-semibold'>{t('links.hreflangFindings')}</h2>
          <p className='mt-1 text-[11px] text-muted-foreground'>{t('links.hreflangFindingsHint')}</p>
        </div>
      </header>
      {withAlternates.length === 0 ? (
        <p className='px-4 py-6 text-sm text-muted-foreground'>{t('links.noAlternates')}</p>
      ) : (
        <ul className='divide-y'>
          {withAlternates.map((page) => (
            <li key={page.id} className='px-4 py-3'>
              <p className='flex flex-wrap items-center gap-2 text-sm'>
                <span className='truncate'>{page.title || page.url}</span>
                <bdi dir='ltr' className='text-[11px] text-muted-foreground'>
                  {pathOf(page.url) || page.url}
                </bdi>
                <Badge variant='secondary' className='text-[10px] font-normal'>
                  {t('links.entries', { n: page.hreflang.entries })}
                </Badge>
              </p>
              <ul className='mt-1.5 grid gap-1'>
                {page.hreflang.rows.map((row) => (
                  <li key={row.id} className='grid gap-0.5 rounded-md border px-2 py-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-2'>
                    <div className='min-w-0'>
                      <bdi dir='ltr' className='font-mono text-[11px] text-muted-foreground'>
                        {row.id}
                      </bdi>
                      <p className='text-xs'>{row.detail}</p>
                    </div>
                    <ContentStateBadge state={row.state} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
