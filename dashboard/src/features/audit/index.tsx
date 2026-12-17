/**
 * Website SEO Audit — every stored page of the selected website, classified from the record and
 * the analysis it already carries.
 *
 * One data source: `GET /api/v1/websites/:id/technical?limit=500`. The screen adds no request of
 * its own and computes no score: `classify.ts` reads the endpoint's fields, everything else is
 * presentation. Filters, the sort and the "jump to a finding" target live in the URL, so a
 * filtered audit and a single finding are both links.
 *
 * Empty, loading and failed are three separate states. A failed read prints the server's status,
 * code and request id; a zero-row answer says which endpoint answered zero rows and why that can
 * happen; a filter that matches nothing says so and offers the way back.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Database, Link2, RefreshCw, Search, X } from 'lucide-react'
import { useI18n } from '@/i18n'
import { toApiFailure } from '@/lib/api'
import { useSiteContext } from '@/context/site-provider'
import { useSyncSiteFromSearch } from '@/hooks/use-sync-site'
import { formatDateTime, formatNumber } from '@/lib/format'
import { PageHeader } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { fetchAudit } from './api'
import {
  CLASS_IDS,
  classifyRow,
  findingAnchor,
  findingParam,
  filterPages,
  parseFindingParam,
  sortPages,
  summaryOf,
  type AuditClassId,
  type Indexability,
  type SortId,
} from './classify'
import { resolveSearch, toSearch, type ResolvedSearch } from './search'
import { useAuditT } from './messages'
import { PageRow } from './page-row'
import { SummaryCard, SortableHeader } from './parts'

/** The product's own "worst first" default per column. */
function defaultDirFor(sort: SortId): 'asc' | 'desc' {
  return sort === 'analysed' || sort === 'problems' ? 'desc' : 'asc'
}

export function AuditFeature() {
  const { lang, t } = useI18n()
  const tt = useAuditT()
  const navigate = useNavigate()
  const search = useSearch({ from: '/_authenticated/audit' })
  const current = useMemo(() => resolveSearch(search), [search])
  useSyncSiteFromSearch(search.site)
  const { siteId, site, sites } = useSiteContext()

  const query = useQuery({
    queryKey: ['audit', siteId || 'none'],
    queryFn: () => fetchAudit(siteId as string),
    enabled: !!siteId,
    retry: (count, error) => {
      const status = (error as { response?: { status?: number } })?.response?.status
      if (status === 401 || status === 403 || status === 404) return false
      return count < 2
    },
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })

  /* the input's own value: filtered immediately, written to the URL after a pause */
  const [text, setText] = useState(current.text)
  const pages = useMemo(() => (query.data?.rows ?? []).map(classifyRow), [query.data])
  const summary = useMemo(() => summaryOf(pages), [pages])
  const filtered = useMemo(
    () =>
      sortPages(
        filterPages(pages, {
          cls: current.cls,
          indexability: current.indexability,
          text,
          sort: current.sort,
          dir: current.dir,
        }),
        current.sort,
        current.dir
      ),
    [pages, current.cls, current.indexability, text, current.sort, current.dir]
  )

  const apply = useCallback(
    (next: Partial<ResolvedSearch>, options?: { replace?: boolean }) => {
      void navigate({
        to: '/audit',
        search: {
          ...toSearch(next, current),
          ...(search.site ? { site: search.site } : {}),
        },
        replace: options?.replace ?? true,
      })
    },
    [navigate, current, search.site]
  )

  const onSort = useCallback(
    (key: string) => {
      const sort = key as SortId
      if (current.sort === sort) apply({ dir: current.dir === 'asc' ? 'desc' : 'asc' })
      else apply({ sort, dir: defaultDirFor(sort) })
    },
    [apply, current.sort, current.dir]
  )

  /* ---- the text filter writes the URL, debounced: a keystroke is not a navigation storm ---- */
  useEffect(() => {
    if (text === current.text) return
    const timer = setTimeout(() => apply({ text }), 400)
    return () => clearTimeout(timer)
  }, [text, current.text, apply])

  /* ---- row expansion; the URL opens one row so a finding link survives a reload ---- */
  const [open, setOpen] = useState<string[]>(() => (current.row ? [current.row] : []))
  const openKey = open.join(',')
  const toggle = useCallback((pageId: string) => {
    setOpen((ids) => (ids.includes(pageId) ? ids.filter((id) => id !== pageId) : [...ids, pageId]))
  }, [])

  const jump = useCallback(
    (pageId: string, key: string) => {
      setOpen((ids) => (ids.includes(pageId) ? ids : [...ids, pageId]))
      apply({ row: pageId, finding: findingParam(pageId, key) })
    },
    [apply]
  )

  /* ---- scroll to the finding the URL names, once it is on screen ---- */
  const active = parseFindingParam(current.finding || undefined)
  const activePage = active?.pageId ?? null
  const activeKey = active?.key ?? null
  const linkedPage = activePage ? pages.find((page) => page.row.id === activePage) : null
  const linkedHidden = !!activePage && !filtered.some((page) => page.row.id === activePage)
  const activeVisible = !!activePage && !!activeKey && !linkedHidden

  useEffect(() => {
    if (!activePage || !activeKey || !activeVisible) return
    const element = document.getElementById(findingAnchor(activePage, activeKey))
    const target = element || document.getElementById('audit-row-' + activePage)
    if (!target) return
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activePage, activeKey, activeVisible, openKey, filtered.length])

  const hasFilters = current.cls !== 'all' || current.indexability !== 'all' || text.trim() !== ''
  const clearFilters = () => {
    setText('')
    setOpen([])
    apply({ cls: 'all', indexability: 'all', text: '', row: null, finding: null })
  }

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={tt('audit.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {tt('audit.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{tt('audit.endpoint')}</bdi>
            </span>
          </span>
        }
        actions={
          <Button
            variant='outline'
            size='sm'
            onClick={() => void query.refetch()}
            disabled={!siteId || query.isFetching}
            data-testid='audit-refresh'
          >
            <RefreshCw className={query.isFetching ? 'size-4 animate-spin' : 'size-4'} />
            {tt('audit.refresh')}
          </Button>
        }
      />

      {!siteId ? (
        <EmptyPanel
          title={sites.length === 0 ? tt('audit.sitesNone') : tt('audit.selectSite')}
          body={sites.length === 0 ? undefined : tt('audit.selectSiteBody')}
        />
      ) : query.error ? (
        <ErrorPanel
          // normalised here: the shared panel would otherwise print axios's own code
          // (ERR_BAD_REQUEST) instead of the server's (EFORBIDDEN), and the server's code is the
          // one a reader can act on.
          error={toApiFailure(query.error)}
          title={tt('audit.errorTitle')}
          onRetry={() => void query.refetch()}
        />
      ) : query.isLoading ? (
        <LoadingPanel rows={7} label={tt('audit.loading')} />
      ) : pages.length === 0 ? (
        <EmptyPanel title={tt('audit.empty')} body={tt('audit.emptyBody')} />
      ) : (
        <>
          <div className='grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7'>
            <SummaryCard
              label={tt('audit.summary.total')}
              value={summary.total}
              hint={tt('audit.summary.totalHint', {
                indexable: formatNumber(summary.indexability.indexable, lang),
                noindex: formatNumber(summary.indexability.noindex, lang),
                unstated: formatNumber(summary.indexability.unstated, lang),
              })}
              active={current.cls === 'all'}
              onClick={() => apply({ cls: 'all' })}
              testId='audit-summary-total'
            />
            {CLASS_IDS.map((cls) => {
              const count = summary.counts[cls]
              const pct = summary.total ? Math.round((count / summary.total) * 100) : 0
              return (
                <SummaryCard
                  key={cls}
                  label={tt(('audit.class.' + cls) as 'audit.class.critical')}
                  value={count}
                  hint={tt('audit.summary.classHint', { pct: formatNumber(pct, lang) })}
                  active={current.cls === cls}
                  onClick={() => apply({ cls: current.cls === cls ? 'all' : cls })}
                  testId={'audit-summary-' + cls}
                />
              )
            })}
          </div>

          <section className='min-w-0 overflow-hidden rounded-xl border bg-card'>
            <div className='flex flex-col gap-2 border-b p-3 lg:flex-row lg:flex-wrap lg:items-center'>
              <div className='relative min-w-0 flex-1 lg:max-w-xs'>
                <Search
                  className='absolute inset-s-2 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={tt('audit.filter.search')}
                  className='h-9 ps-8'
                  aria-label={tt('audit.filter.search')}
                  data-testid='audit-filter-search'
                />
              </div>
              <Select
                value={current.cls}
                onValueChange={(value) => apply({ cls: value as AuditClassId | 'all' })}
              >
                <SelectTrigger size='sm' aria-label={tt('audit.filter.class')} data-testid='audit-filter-class'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{tt('audit.filter.allClasses')}</SelectItem>
                  {CLASS_IDS.map((cls) => (
                    <SelectItem key={cls} value={cls}>
                      {tt(('audit.class.' + cls) as 'audit.class.critical')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={current.indexability}
                onValueChange={(value) => apply({ indexability: value as Indexability | 'all' })}
              >
                <SelectTrigger size='sm' aria-label={tt('audit.filter.index')} data-testid='audit-filter-index'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{tt('audit.filter.allIndex')}</SelectItem>
                  <SelectItem value='noindex'>{tt('audit.index.noindex')}</SelectItem>
                  <SelectItem value='unstated'>{tt('audit.index.unstated')}</SelectItem>
                  <SelectItem value='indexable'>{tt('audit.index.indexable')}</SelectItem>
                </SelectContent>
              </Select>
              <Select value={current.sort} onValueChange={(value) => apply({ sort: value as SortId, dir: defaultDirFor(value as SortId) })}>
                <SelectTrigger size='sm' aria-label={tt('audit.filter.sort')} data-testid='audit-filter-sort'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='score'>{tt('audit.col.score')}</SelectItem>
                  <SelectItem value='readability'>{tt('audit.col.readability')}</SelectItem>
                  <SelectItem value='problems'>{tt('audit.col.problems')}</SelectItem>
                  <SelectItem value='analysed'>{tt('audit.col.analysed')}</SelectItem>
                  <SelectItem value='indexability'>{tt('audit.col.index')}</SelectItem>
                  <SelectItem value='page'>{tt('audit.col.page')}</SelectItem>
                </SelectContent>
              </Select>
              <span className='text-xs text-muted-foreground' data-testid='audit-filtered-count'>
                {tt('audit.filtered', {
                  n: formatNumber(filtered.length, lang),
                  total: formatNumber(pages.length, lang),
                })}
              </span>
              {hasFilters ? (
                <Button variant='ghost' size='sm' onClick={clearFilters} data-testid='audit-clear'>
                  <X className='size-4' />
                  {tt('audit.clear')}
                </Button>
              ) : null}
            </div>

            {linkedHidden && linkedPage ? (
              <div className='flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground'>
                <Link2 className='size-3' aria-hidden='true' />
                <span>{tt('audit.linkedHidden')}</span>
                <Button variant='outline' size='sm' onClick={clearFilters}>
                  {tt('audit.clear')}
                </Button>
              </div>
            ) : null}

            {filtered.length === 0 ? (
              <div className='p-3'>
                {current.cls !== 'all' && !text.trim() && current.indexability === 'all' ? (
                  <EmptyPanel
                    title={tt('audit.noMatchClass', {
                      cls: tt(('audit.class.' + current.cls) as 'audit.class.critical'),
                    })}
                    body={tt('audit.noMatchClassBody', {
                      total: formatNumber(pages.length, lang),
                      cls: tt(('audit.class.' + current.cls) as 'audit.class.critical'),
                    })}
                  />
                ) : (
                  <EmptyPanel title={tt('audit.noMatch')} body={tt('audit.noMatchBody')} />
                )}
                <div className='mt-2 flex justify-center'>
                  <Button variant='outline' size='sm' onClick={clearFilters}>
                    {tt('audit.clear')}
                  </Button>
                </div>
              </div>
            ) : (
              /* `relative` is not decoration: the sr-only span in the last header cell is
                 absolutely positioned, so without a positioned ancestor here its static position
                 would escape this scroll container and give the whole page a horizontal scroll
                 bar at 390 px. */
              <div className='relative min-w-0 overflow-x-auto'>
                <table className='w-full min-w-[860px] text-sm' data-testid='audit-table'>
                  <thead className='bg-muted/40'>
                    <tr>
                      <SortableHeader
                        label={tt('audit.col.page')}
                        column={tt('audit.col.page')}
                        sortKey='page'
                        sort={current.sort}
                        dir={current.dir}
                        onSort={onSort}
                      />
                      <th scope='col' className='px-3 py-2 text-start text-xs font-medium text-muted-foreground'>
                        {tt('audit.col.class')}
                      </th>
                      <SortableHeader
                        label={tt('audit.col.score')}
                        column={tt('audit.col.score')}
                        sortKey='score'
                        sort={current.sort}
                        dir={current.dir}
                        onSort={onSort}
                      />
                      <SortableHeader
                        label={tt('audit.col.readability')}
                        column={tt('audit.col.readability')}
                        sortKey='readability'
                        sort={current.sort}
                        dir={current.dir}
                        onSort={onSort}
                      />
                      <SortableHeader
                        label={tt('audit.col.problems')}
                        column={tt('audit.col.problems')}
                        sortKey='problems'
                        sort={current.sort}
                        dir={current.dir}
                        onSort={onSort}
                      />
                      <SortableHeader
                        label={tt('audit.col.index')}
                        column={tt('audit.col.index')}
                        sortKey='indexability'
                        sort={current.sort}
                        dir={current.dir}
                        onSort={onSort}
                      />
                      <SortableHeader
                        label={tt('audit.col.analysed')}
                        column={tt('audit.col.analysed')}
                        sortKey='analysed'
                        sort={current.sort}
                        dir={current.dir}
                        onSort={onSort}
                      />
                      <th scope='col' className='px-3 py-2 text-end text-xs font-medium text-muted-foreground'>
                        <span className='sr-only'>{tt('audit.col.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((page) => (
                      <PageRow
                        key={page.row.id}
                        page={page}
                        siteId={siteId}
                        expanded={open.includes(page.row.id)}
                        activeFinding={activeVisible ? activeKey : null}
                        onToggle={() => toggle(page.row.id)}
                        onJump={jump}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <footer className='grid gap-2 border-t px-4 py-3 text-[11px] text-muted-foreground'>
              <p className='flex flex-wrap items-center gap-x-2 gap-y-1'>
                <span>
                  {tt('audit.generatedAt')}: {query.data ? formatDateTime(query.data.generatedAt, lang) : '—'}
                </span>
                <span>·</span>
                <span>{tt('audit.period')}</span>
              </p>
              <p>
                {tt('audit.index.note')} {tt('audit.openEditorNote')}
              </p>
              {query.data?.hasMore ? (
                <p className='text-status-warning'>
                  {tt('audit.truncated', {
                    n: formatNumber(query.data.count, lang),
                    total: formatNumber(query.data.total, lang),
                  })}
                </p>
              ) : null}
              <details>
                <summary className='cursor-pointer text-[11px] font-medium text-foreground'>
                  {tt('audit.rules.title')}
                </summary>
                <div className='mt-2 grid gap-1.5'>
                  <p>{tt('audit.rules.intro')}</p>
                  <ol className='grid list-decimal gap-1 ps-4'>
                    <li>
                      <b>{tt('audit.class.unanalysed')}</b> — {tt('audit.rules.unanalysed')}
                    </li>
                    <li>
                      <b>{tt('audit.class.unavailable')}</b> — {tt('audit.rules.unavailable')}
                    </li>
                    <li>
                      <b>{tt('audit.class.critical')}</b> — {tt('audit.rules.critical')}
                    </li>
                    <li>
                      <b>{tt('audit.class.seo')}</b> — {tt('audit.rules.seo')}
                    </li>
                    <li>
                      <b>{tt('audit.class.improve')}</b> — {tt('audit.rules.improve')}
                    </li>
                    <li>
                      <b>{tt('audit.class.optimized')}</b> — {tt('audit.rules.optimized')}
                    </li>
                  </ol>
                  <p>{tt('audit.rules.precedence')}</p>
                </div>
              </details>
              {query.data?.limitations?.length ? (
                <details>
                  <summary className='cursor-pointer text-[11px] font-medium text-foreground'>
                    {tt('audit.limitations')}
                  </summary>
                  <ul className='mt-1 grid list-disc gap-1 ps-4'>
                    {query.data.limitations.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <p>
                {tt('audit.endpoint')} · {t('common.site')}: {site?.name || siteId} ·{' '}
                <bdi dir='ltr'>{query.data?.websiteId || siteId}</bdi>
              </p>
            </footer>
          </section>
        </>
      )}
    </div>
  )
}
