import { Fragment, useMemo, useState } from 'react'
import { ChevronDown, Database, Info } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { ContentStateBadge } from './state-badge'
import { useContentIntel } from './data'
import type { IntelRow, PageIntel, StateCounts } from './types'

/**
 * Content Intelligence, from `GET /api/v1/websites/:id/content-intel`.
 *
 * Every number on this screen is produced by the product's own content module over the stored
 * pages. A row that could not be measured keeps the state the module reported (`needs_site`,
 * `not_applicable`, `unsupported`) and its own sentence; nothing here upgrades a heuristic into
 * a fact, and no chart is drawn from a check that did not run.
 */
export function ContentIntelFeature({ siteId }: { siteId: string | null }) {
  const { lang, t } = useI18n()
  const { site } = useSiteContext()
  const intel = useContentIntel(siteId)
  const data = intel.data

  const [openPage, setOpenPage] = useState<string | null>(null)

  // Rows that say "this could not be computed", deduplicated by id: the same check appears once
  // per page, and the reason is the same sentence.
  const unavailable = useMemo(() => {
    if (!data) return [] as IntelRow[]
    const all: IntelRow[] = [...data.site.rows, ...data.pages.flatMap((p) => p.rows)]
    const seen = new Map<string, IntelRow>()
    for (const row of all) {
      if (row.state !== 'needs_site' && row.state !== 'unsupported' && row.state !== 'not_applicable') continue
      if (!seen.has(row.id)) seen.set(row.id, row)
    }
    return [...seen.values()]
  }, [data])

  if (!siteId) {
    return (
      <div className='grid gap-5'>
        <PageHeader title={t('nav.contentIntelligence')} description={t('ci.subtitle')} />
        <EmptyPanel title={t('ci.selectSite')} body={t('ci.selectSiteBody')} />
      </div>
    )
  }

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={t('nav.contentIntelligence')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {t('ci.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>GET /api/v1/websites/:id/content-intel</bdi>
            </span>
          </span>
        }
      />

      {intel.error ? (
        <ErrorPanel error={intel.error} onRetry={() => void intel.refetch()} />
      ) : intel.isLoading || !data ? (
        <LoadingPanel rows={5} label={t('shell.loading')} />
      ) : data.source.pages === 0 ? (
        <EmptyPanel title={t('ci.emptySite')} body={site?.name} />
      ) : (
        <>
          <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-4'>
            <StatCard
              label={t('ci.pagesRead')}
              value={formatNumber(data.source.pages, lang)}
              hint={`${formatNumber(data.source.withContent, lang)} ${t('ci.withContent')}`}
            />
            <StatCard
              label={t('state.confirmed')}
              value={formatNumber(data.counts.confirmed, lang)}
              hint={t('ci.rowsTotal', { n: formatNumber(data.counts.rows, lang) })}
            />
            <StatCard
              label={t('state.heuristic')}
              value={formatNumber(data.counts.heuristic, lang)}
              hint={t('ci.heuristicHint')}
            />
            <StatCard
              label={t('ci.cannibal')}
              value={formatNumber(data.site.cannibalization.length, lang)}
              hint={t('ci.cannibalHint')}
            />
          </div>

          <section className='rounded-xl border bg-card' data-testid='ci-states'>
            <header className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3'>
              <h2 className='text-sm font-semibold'>{t('ci.byState')}</h2>
              <span className='text-[11px] text-muted-foreground'>
                {t('ci.rowsTotal', { n: formatNumber(data.counts.rows, lang) })}
              </span>
            </header>
            <div className='flex flex-wrap gap-2 px-4 py-3'>
              {(['confirmed', 'heuristic', 'needs_site', 'not_applicable', 'unsupported'] as const).map((state) => (
                <span key={state} className='inline-flex items-center gap-2 rounded-lg border px-2 py-1'>
                  <ContentStateBadge state={state} />
                  <b className='text-xs tabular-nums'>{formatNumber(data.counts[state as keyof StateCounts], lang)}</b>
                </span>
              ))}
            </div>
          </section>

          <section className='overflow-hidden rounded-xl border bg-card' data-testid='ci-site-rows'>
            <header className='border-b px-4 py-3'>
              <h2 className='text-sm font-semibold'>{t('ci.siteFindings')}</h2>
              <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.siteFindingsHint')}</p>
            </header>
            <ul className='divide-y'>
              {data.site.rows.map((row) => (
                <RowItem key={row.id} row={row} lang={lang} />
              ))}
            </ul>
          </section>

          <DuplicationPanel data={data} />

          <section className='overflow-hidden rounded-xl border bg-card' data-testid='ci-pages'>
            <header className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3'>
              <div>
                <h2 className='text-sm font-semibold'>{t('ci.perPage')}</h2>
                <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.perPageHint')}</p>
              </div>
              <span className='text-[11px] text-muted-foreground'>
                {t('ci.pagesRead')}: {formatNumber(data.pages.length, lang)}
              </span>
            </header>
            <div className='overflow-x-auto'>
              <table className='w-full min-w-[820px] text-sm'>
                <thead className='bg-muted/40 text-xs text-muted-foreground'>
                  <tr>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.page')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.keyphrase')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.words')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.paragraphs')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.coverage')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.repeats')}</th>
                    <th className='px-3 py-2 text-start font-medium'>{t('ci.state')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages.map((page) => {
                    const open = openPage === page.id
                    return (
                      <Fragment key={page.id}>
                        <tr className='border-t align-top'>
                          <td className='max-w-72 px-3 py-2'>
                            <button
                              type='button'
                              className='flex w-full items-start gap-1 text-start hover:underline'
                              aria-expanded={open}
                              aria-controls={'ci-page-' + page.id}
                              onClick={() => setOpenPage(open ? null : page.id)}
                              data-testid='ci-page-toggle'
                            >
                              <ChevronDown
                                className={'mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform ' + (open ? 'rotate-180' : '')}
                                aria-hidden='true'
                              />
                              <span className='min-w-0'>
                                <span className='block truncate'>{page.title || page.url}</span>
                                <bdi dir='ltr' className='block truncate text-[11px] text-muted-foreground'>
                                  {pathOf(page.url) || page.url} · {page.lang}
                                </bdi>
                              </span>
                            </button>
                          </td>
                          <td className='max-w-48 px-3 py-2 text-xs'>
                            {page.coverage.primaryPhrase ? (
                              <>
                                <span dir='auto' className='block truncate'>
                                  {page.coverage.primaryPhrase}
                                </span>
                                <Badge variant='outline' className='mt-1 text-[10px] font-normal'>
                                  {page.keyphraseSupplied ? t('ci.supplied') : t('ci.derived')}
                                </Badge>
                              </>
                            ) : (
                              <span className='text-muted-foreground'>—</span>
                            )}
                          </td>
                          <td className='px-3 py-2 tabular-nums'>{formatNumber(page.inventory.words, lang)}</td>
                          <td className='px-3 py-2 tabular-nums'>{formatNumber(page.inventory.paragraphs, lang)}</td>
                          <td className='px-3 py-2 tabular-nums'>
                            {page.coverage.pct === null ? (
                              <span className='text-muted-foreground'>—</span>
                            ) : (
                              <>
                                <span className='block'>{formatNumber(page.coverage.pct, lang)}%</span>
                                <span className='block text-[11px] text-muted-foreground'>
                                  {formatNumber(page.coverage.covered, lang)} / {formatNumber(page.coverage.paragraphs, lang)}
                                </span>
                              </>
                            )}
                          </td>
                          <td className='px-3 py-2 tabular-nums'>{formatNumber(page.repeats.count, lang)}</td>
                          <td className='px-3 py-2'>
                            <span className='flex flex-wrap gap-1'>
                              {page.counts.confirmed > 0 ? (
                                <span className='inline-flex items-center gap-1'>
                                  <ContentStateBadge state='confirmed' />
                                  <b className='text-[11px] tabular-nums'>{formatNumber(page.counts.confirmed, lang)}</b>
                                </span>
                              ) : null}
                              {page.counts.heuristic > 0 ? (
                                <span className='inline-flex items-center gap-1'>
                                  <ContentStateBadge state='heuristic' />
                                  <b className='text-[11px] tabular-nums'>{formatNumber(page.counts.heuristic, lang)}</b>
                                </span>
                              ) : null}
                              {page.counts.not_applicable > 0 || page.counts.needs_site > 0 ? (
                                <span className='inline-flex items-center gap-1'>
                                  <ContentStateBadge state='not_applicable' />
                                  <b className='text-[11px] tabular-nums'>
                                    {formatNumber(page.counts.not_applicable + page.counts.needs_site, lang)}
                                  </b>
                                </span>
                              ) : null}
                            </span>
                          </td>
                        </tr>
                        {open ? (
                          <tr className='border-t bg-muted/20' id={'ci-page-' + page.id}>
                            <td colSpan={7} className='px-3 py-3'>
                              <PageDetail page={page} lang={lang} />
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <footer className='border-t px-4 py-2 text-[11px] text-muted-foreground'>
              {t('ci.sourceNote', { n: formatNumber(data.source.pages, lang) })}
              {data.source.truncated ? ' · ' + t('ci.truncated', { n: formatNumber(data.source.pages, lang) }) : null}
            </footer>
          </section>

          <section className='rounded-xl border bg-card' data-testid='ci-unavailable'>
            <header className='flex items-start gap-2 border-b px-4 py-3'>
              <Info className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
              <div>
                <h2 className='text-sm font-semibold'>{t('ci.notComputed')}</h2>
                <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.notComputedBody')}</p>
              </div>
            </header>
            <ul className='divide-y'>
              {unavailable.map((row) => (
                <li key={row.id} className='flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-start sm:gap-3'>
                  <ContentStateBadge state={row.state} className='sm:mt-0.5' />
                  <div className='min-w-0'>
                    <bdi dir='ltr' className='font-mono text-[11px]'>
                      {row.id}
                    </bdi>
                    <p className='text-xs text-muted-foreground'>{row.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
            <details className='border-t px-4 py-3'>
              <summary className='cursor-pointer text-xs font-medium'>{t('ci.limits')}</summary>
              <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.limitsNote')}</p>
              <ul className='mt-2 grid gap-1'>
                {[...data.limits.content, ...data.limits.technical].map((limit) => (
                  <li key={limit} dir='ltr' className='text-start text-[11px] text-muted-foreground'>
                    • {limit}
                  </li>
                ))}
              </ul>
            </details>
          </section>
        </>
      )}
    </div>
  )
}

/** One finding row: id, state, the module's own detail, and where the measurement stops. */
function RowItem({ row, lang }: { row: IntelRow; lang: 'ar' | 'en' }) {
  const { t } = useI18n()
  return (
    <li className='grid gap-1 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-3'>
      <div className='min-w-0'>
        <div className='flex flex-wrap items-center gap-2'>
          <bdi dir='ltr' className='font-mono text-[11px] text-muted-foreground'>
            {row.id}
          </bdi>
          {typeof row.count === 'number' ? (
            <Badge variant='secondary' className='text-[10px] font-normal'>
              {formatNumber(row.count, lang)}
            </Badge>
          ) : null}
          {row.score !== null && row.score !== undefined ? (
            <Badge variant='outline' className='text-[10px] font-normal'>
              {formatNumber(row.score, lang)}%
            </Badge>
          ) : null}
        </div>
        <p className='mt-1 text-sm'>{row.detail}</p>
        {row.scoreBasis ? <p className='text-[11px] text-muted-foreground'>{row.scoreBasis}</p> : null}
        <p className='mt-0.5 text-[11px] text-muted-foreground'>
          <span className='font-medium'>{t('ci.recommendation')}: </span>
          {row.recommendation}
        </p>
        <p className='text-[11px] text-muted-foreground'>
          <span className='font-medium'>{t('ci.limitation')}: </span>
          {row.limitation}
        </p>
      </div>
      <ContentStateBadge state={row.state} />
    </li>
  )
}

/** Duplicate, near-duplicate, similar and cannibalisation signals, with their states kept. */
function DuplicationPanel({ data }: { data: NonNullable<ReturnType<typeof useContentIntel>['data']> }) {
  const { lang, t } = useI18n()
  const groups: { id: string; state: string; title: string; body: React.ReactNode }[] = []

  const listOf = (urls: string[]) => (
    <ul className='mt-1 grid gap-0.5'>
      {urls.map((u) => (
        <li key={u} dir='ltr' className='text-start text-[11px] text-muted-foreground'>
          {u}
        </li>
      ))}
    </ul>
  )

  const groupBlock = (id: string, state: string, title: string, items: { urls?: string[]; key?: string }[]) => ({
    id,
    state,
    title,
    body: items.length ? (
      <ul className='mt-1 grid gap-1'>
        {items.map((g, i) => (
          <li key={String(g.key || i)} className='rounded-md border p-2'>
            {g.key ? (
              <p dir='auto' className='text-xs'>
                {g.key}
              </p>
            ) : null}
            {listOf(g.urls || [])}
          </li>
        ))}
      </ul>
    ) : (
      <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.noGroup')}</p>
    ),
  })

  groups.push(groupBlock('site/duplicate-titles', 'confirmed', t('ci.dupTitles'), data.site.duplicateTitles))
  groups.push(groupBlock('site/duplicate-descriptions', 'confirmed', t('ci.dupDescriptions'), data.site.duplicateDescriptions))
  groups.push(groupBlock('site/duplicate-content', 'confirmed', t('ci.dupContent'), data.site.duplicateContent))

  const pairs = (rows: { a: string; b: string; similarity?: number }[], state: string) =>
    rows.length ? (
      <ul className='mt-1 grid gap-1'>
        {rows.map((p) => (
          <li key={p.a + p.b} className='rounded-md border p-2'>
            <p dir='ltr' className='text-start text-[11px]'>
              {p.a} ↔ {p.b}
              {typeof p.similarity === 'number' ? (
                <span className='text-muted-foreground'> · {formatNumber(p.similarity * 100, lang)}%</span>
              ) : null}
            </p>
            <div className='mt-1'>
              <ContentStateBadge state={state} />
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.noGroup')}</p>
    )

  groups.push({
    id: 'site/near-duplicate-content',
    state: 'heuristic',
    title: t('ci.nearDuplicate'),
    body: pairs(data.site.nearDuplicateContent, 'heuristic'),
  })
  groups.push({
    id: 'site/similar-content',
    state: 'heuristic',
    title: t('ci.similarContent'),
    body: pairs(data.site.similarContent, 'heuristic'),
  })
  groups.push({
    id: 'site/keyword-cannibalization',
    state: 'heuristic',
    title: t('ci.cannibal'),
    body: data.site.cannibalization.length ? (
      <ul className='mt-1 grid gap-1'>
        {data.site.cannibalization.map((p) => (
          <li key={p.a + p.b} className='rounded-md border p-2'>
            <p dir='ltr' className='text-start text-[11px]'>
              {p.a} ↔ {p.b}
            </p>
            <p dir='auto' className='text-xs'>
              {p.reason}
            </p>
            {p.shared.length ? (
              <p className='mt-1 text-[11px] text-muted-foreground'>
                {t('ci.sharedPhrases')}: <span dir='auto'>{p.shared.join(' · ')}</span>
              </p>
            ) : null}
            <div className='mt-1'>
              <ContentStateBadge state={p.state} />
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.noGroup')}</p>
    ),
  })

  return (
    <section className='overflow-hidden rounded-xl border bg-card' data-testid='ci-duplication'>
      <header className='border-b px-4 py-3'>
        <h2 className='text-sm font-semibold'>{t('ci.duplication')}</h2>
        <p className='mt-1 text-[11px] text-muted-foreground'>{t('ci.duplicationHint')}</p>
      </header>
      <div className='grid gap-3 p-4 md:grid-cols-2'>
        {groups.map((g) => (
          <div key={g.id} className='rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <h3 className='text-xs font-medium'>{g.title}</h3>
              <ContentStateBadge state={g.state} />
            </div>
            {g.body}
          </div>
        ))}
      </div>
    </section>
  )
}

/** What the module measured for one page: its rows, its strongest terms, phrases and topics. */
function PageDetail({ page, lang }: { page: PageIntel; lang: 'ar' | 'en' }) {
  const { t } = useI18n()
  return (
    <div className='grid gap-3'>
      {!page.hasContent ? (
        <p className='text-xs text-status-warning'>{t('ci.noContentPage')}</p>
      ) : null}
      <div className='grid gap-2'>
        <h3 className='text-xs font-semibold'>{t('ci.pageFindings')}</h3>
        <ul className='grid gap-1.5'>
          {page.rows.map((row) => (
            <li key={row.id} className='grid gap-0.5 rounded-md border bg-card px-2 py-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-2'>
              <div className='min-w-0'>
                <bdi dir='ltr' className='font-mono text-[11px] text-muted-foreground'>
                  {row.id}
                </bdi>
                <p className='text-xs'>{row.detail}</p>
                <p className='text-[11px] text-muted-foreground'>
                  {t('ci.limitation')}: {row.limitation}
                </p>
              </div>
              <ContentStateBadge state={row.state} />
            </li>
          ))}
        </ul>
      </div>
      <div className='grid gap-3 sm:grid-cols-3'>
        <div>
          <h3 className='text-xs font-semibold'>{t('ci.topTerms')}</h3>
          <ul className='mt-1 grid gap-0.5'>
            {page.terms.length ? (
              page.terms.map((term) => (
                <li key={term.stem} className='flex items-baseline justify-between gap-2 text-[11px]'>
                  <span dir='auto' className='truncate'>
                    {term.term}
                  </span>
                  <b className='tabular-nums'>{formatNumber(term.count, lang)}</b>
                </li>
              ))
            ) : (
              <li className='text-[11px] text-muted-foreground'>—</li>
            )}
          </ul>
        </div>
        <div>
          <h3 className='text-xs font-semibold'>{t('ci.topPhrases')}</h3>
          <ul className='mt-1 grid gap-0.5'>
            {page.phrases.length ? (
              page.phrases.map((phrase) => (
                <li key={phrase.stem} className='flex items-baseline justify-between gap-2 text-[11px]'>
                  <span dir='auto' className='truncate'>
                    {phrase.phrase}
                  </span>
                  <b className='tabular-nums'>{formatNumber(phrase.count, lang)}</b>
                </li>
              ))
            ) : (
              <li className='text-[11px] text-muted-foreground'>—</li>
            )}
          </ul>
        </div>
        <div>
          <h3 className='text-xs font-semibold'>
            {t('ci.topics')} <ContentStateBadge state='heuristic' className='ms-1 align-middle' />
          </h3>
          <ul className='mt-1 grid gap-0.5'>
            {page.topics.length ? (
              page.topics.map((topic) => (
                <li key={topic.topic} className='flex items-baseline justify-between gap-2 text-[11px]'>
                  <span dir='auto' className='truncate'>
                    {topic.topic}
                  </span>
                  <span className='tabular-nums text-muted-foreground'>{formatNumber(topic.weight, lang)}</span>
                </li>
              ))
            ) : (
              <li className='text-[11px] text-muted-foreground'>—</li>
            )}
          </ul>
        </div>
      </div>
    </div>
  )
}
