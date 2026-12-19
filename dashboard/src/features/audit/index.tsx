/**
 * Website SEO Audit — every stored page of the selected website, reported on three independent
 * axes instead of one label.
 *
 *   content analysis    was the page analysed, and what did the stored analysis say? (state, score
 *                       band, and the assessments it rated — a high score never hides a bad note)
 *   indexing directives what the record tells crawlers (`noindex` / `indexable` / none stored)
 *   technical issues    the engine validators' structural findings (JSON-LD, hreflang)
 *
 * One data source: `GET /api/v1/websites/:id/technical?limit=500`. The screen adds no request of
 * its own and computes no score: `classify.ts` reads the endpoint's fields, everything else is
 * presentation. Filters, the sort and the "jump to a finding" target live in the URL, so a filtered
 * audit and a single finding are both links.
 *
 * Two actions are real and both go through routes this build serves:
 *   «تحليل الآن»        POST /api/admin/sites/:id/bulk-analysis — the only route that persists an
 *                      analysis; the screen reports the page ids the server said it analysed.
 *   «معاينة الإصلاح»     a preview of one change; the only write it can perform is `robots` on the
 *                      page record (PUT /v1/websites/:id/pages/:pid), behind an explicit confirm.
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
import { runSiteAnalysis } from './actions'
import { fetchAudit } from './api'
import {
  ANALYSIS_IDS,
  INDEXABILITY_IDS,
  classifyRow,
  findingAnchor,
  findingParam,
  filterPages,
  parseFindingParam,
  sortPages,
  summaryOf,
  type AnalysisFilter,
  type ClassifiedPage,
  type Indexability,
  type SortId,
} from './classify'
import type { FixPreview } from './fixes'
import { FixDialog } from './fix-dialog'
import { resolveSearch, toSearch, type ResolvedSearch } from './search'
import { useAuditT } from './messages'
import { PageRow } from './page-row'
import { SummaryCard, SortableHeader } from './parts'

/** The product's own "worst first" default per column. */
function defaultDirFor(sort: SortId): 'asc' | 'desc' {
  return sort === 'analysed' || sort === 'problems' ? 'desc' : 'asc'
}

type RunState =
  | { state: 'running'; pageId: string }
  | { state: 'done'; text: string; tone: string }
  | null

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
  const [run, setRun] = useState<RunState>(null)
  const [fix, setFix] = useState<{ preview: FixPreview; pageId: string; version: number | null } | null>(null)
  const pages = useMemo(() => (query.data?.rows ?? []).map(classifyRow), [query.data])
  const summary = useMemo(() => summaryOf(pages), [pages])
  const filtered = useMemo(
    () =>
      sortPages(
        filterPages(pages, {
          analysis: current.analysis,
          indexability: current.indexability,
          technical: current.technical,
          text,
          sort: current.sort,
          dir: current.dir,
        }),
        current.sort,
        current.dir
      ),
    [pages, current.analysis, current.indexability, current.technical, text, current.sort, current.dir]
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
  const linkedHidden =
    !!activePage &&
    !filtered.some((page) => page.row.id === activePage)
  const activeVisible = !!activePage && !!activeKey && !linkedHidden

  useEffect(() => {
    if (!activePage || !activeKey || !activeVisible) return
    const element = document.getElementById(findingAnchor(activePage, activeKey))
    const target = element || document.getElementById('audit-row-' + activePage)
    if (!target) return
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activePage, activeKey, activeVisible, openKey, filtered.length])

  /* ---- «تحليل الآن»: run the persisted analysis and report what the server said it did ---- */
  const analyse = useCallback(
    async (page: ClassifiedPage) => {
      if (!siteId) return
      setRun({ state: 'running', pageId: page.row.id })
      try {
        const out = await runSiteAnalysis(siteId, {
          maxPages: 25,
          includeAnalysed: page.analysisState === 'scored',
        })
        const analysedHere = out.analysed.some((one) => one.id === page.row.id)
        const extra = out.totals.skipped || out.totals.errors
          ? ' · ' + tt('audit.action.analysePartial', { skipped: out.totals.skipped, errors: out.totals.errors })
          : ''
        setRun({
          state: 'done',
          tone: analysedHere ? 'text-status-good' : 'text-status-warning',
          text: analysedHere
            ? tt('audit.action.analyseDone', {
                n: out.totals.analysedNow,
                limit: out.limits.pageLimit,
              }) + extra
            : tt('audit.action.analyseNotThis', {
                n: out.totals.analysedNow,
                limit: out.limits.pageLimit,
              }) + extra,
        })
        await query.refetch()
      } catch (error) {
        const failure = toApiFailure(error)
        setRun({
          state: 'done',
          tone: 'text-status-bad',
          text: tt('audit.action.analyseFailed', { code: failure.code, message: failure.message }),
        })
      }
    },
    [siteId, query, tt]
  )

  const hasFilters =
    current.analysis !== 'all' || current.indexability !== 'all' || current.technical !== 'all' || text.trim() !== ''
  const clearFilters = () => {
    setText('')
    setOpen([])
    apply({ analysis: 'all', indexability: 'all', technical: 'all', text: '', row: null, finding: null })
  }

  const noMatchIsAxis = current.analysis !== 'all' || current.indexability !== 'all' || current.technical !== 'all'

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
          {/* ---- counters: one per axis, never one combined verdict ---- */}
          <div className='grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8' data-testid='audit-summary'>
            <SummaryCard
              label={tt('audit.summary.total')}
              value={summary.total}
              hint={tt('audit.summary.totalHint', {
                indexable: formatNumber(summary.indexability.indexable, lang),
                noindex: formatNumber(summary.noindex, lang),
                unstated: formatNumber(summary.indexability.unstated, lang),
              })}
              active={!hasFilters}
              onClick={() =>
                apply({ analysis: 'all', indexability: 'all', technical: 'all', text: '', row: null, finding: null })
              }
              testId='audit-summary-total'
            />
            <SummaryCard
              label={tt('audit.summary.analysed')}
              value={summary.scored}
              hint={tt('audit.summary.analysedHint', {
                bad: formatNumber(summary.bands.bad, lang),
                ok: formatNumber(summary.bands.ok, lang),
                good: formatNumber(summary.bands.good, lang),
              })}
              active={false}
              testId='audit-summary-analysed'
            />
            <SummaryCard
              label={tt('audit.summary.unanalysed')}
              value={summary.unanalysed}
              hint={tt('audit.summary.unanalysedHint', { unscored: formatNumber(summary.unscored, lang) })}
              active={current.analysis === 'unanalysed'}
              onClick={() => apply({ analysis: current.analysis === 'unanalysed' ? 'all' : 'unanalysed' })}
              testId='audit-summary-unanalysed'
            />
            <SummaryCard
              label={tt('audit.summary.bandBad')}
              value={summary.bands.bad}
              hint={tt('audit.summary.bandBadHint')}
              tone={summary.bands.bad ? 'text-status-bad' : undefined}
              active={current.analysis === 'bad'}
              onClick={() => apply({ analysis: current.analysis === 'bad' ? 'all' : 'bad' })}
              testId='audit-summary-band-bad'
            />
            <SummaryCard
              label={tt('audit.summary.bandOk')}
              value={summary.bands.ok}
              hint={tt('audit.summary.bandOkHint')}
              tone={summary.bands.ok ? 'text-status-warning' : undefined}
              active={current.analysis === 'ok'}
              onClick={() => apply({ analysis: current.analysis === 'ok' ? 'all' : 'ok' })}
              testId='audit-summary-band-ok'
            />
            <SummaryCard
              label={tt('audit.summary.bandGood')}
              value={summary.bands.good}
              hint={tt('audit.summary.bandGoodHint')}
              tone={summary.bands.good ? 'text-status-good' : undefined}
              active={current.analysis === 'good'}
              onClick={() => apply({ analysis: current.analysis === 'good' ? 'all' : 'good' })}
              testId='audit-summary-band-good'
            />
            <SummaryCard
              label={tt('audit.summary.noindex')}
              value={summary.noindex}
              hint={tt('audit.summary.noindexHint', { bad: formatNumber(summary.badAssessments, lang) })}
              tone={summary.noindex ? 'text-status-bad' : undefined}
              active={current.indexability === 'noindex'}
              onClick={() => apply({ indexability: current.indexability === 'noindex' ? 'all' : 'noindex' })}
              testId='audit-summary-noindex'
            />
            <SummaryCard
              label={tt('audit.summary.technical')}
              value={summary.technicalPages}
              hint={tt('audit.summary.technicalHint')}
              active={current.technical === 'issues'}
              onClick={() => apply({ technical: current.technical === 'issues' ? 'all' : 'issues' })}
              testId='audit-summary-technical'
            />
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
                value={current.analysis}
                onValueChange={(value) => apply({ analysis: value as AnalysisFilter | 'all' })}
              >
                <SelectTrigger size='sm' aria-label={tt('audit.filter.analysis')} data-testid='audit-filter-analysis'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{tt('audit.filter.allAnalysis')}</SelectItem>
                  {ANALYSIS_IDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {tt(('audit.analysis.' + value) as 'audit.analysis.unanalysed')}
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
                  {INDEXABILITY_IDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {tt(('audit.index.' + value) as 'audit.index.noindex')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={current.technical}
                onValueChange={(value) => apply({ technical: value as 'issues' | 'clean' | 'all' })}
              >
                <SelectTrigger size='sm' aria-label={tt('audit.filter.technical')} data-testid='audit-filter-technical'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{tt('audit.filter.allTechnical')}</SelectItem>
                  <SelectItem value='issues'>{tt('audit.filter.techIssues')}</SelectItem>
                  <SelectItem value='clean'>{tt('audit.filter.techClean')}</SelectItem>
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

            {run ? (
              <p
                className={
                  'border-b px-3 py-2 text-[11px] ' + (run.state === 'running' ? 'text-muted-foreground' : run.tone)
                }
                data-testid='audit-analysis-run'
                data-state={run.state}
              >
                {run.state === 'running' ? tt('audit.action.analysing') : run.text}
              </p>
            ) : null}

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
                {noMatchIsAxis ? (
                  <EmptyPanel
                    title={tt('audit.noMatchAxis')}
                    body={tt('audit.noMatchAxisBody', { total: formatNumber(pages.length, lang) })}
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
                <table className='w-full min-w-[960px] text-sm' data-testid='audit-table'>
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
                        {tt('audit.col.analysis')}
                      </th>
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
                      <th scope='col' className='px-3 py-2 text-start text-xs font-medium text-muted-foreground'>
                        {tt('audit.col.technical')}
                      </th>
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
                        analysisBusy={run?.state === 'running' && run.pageId === page.row.id}
                        onToggle={() => toggle(page.row.id)}
                        onJump={jump}
                        onAnalyse={(target) => void analyse(target)}
                        onPreview={(request) =>
                          setFix({ preview: request.preview, pageId: request.page.row.id, version: request.page.row.version })
                        }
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
              <p>{tt('audit.index.note')} {tt('audit.studioNote')}</p>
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
                      <b>{tt('audit.axis.analysis')}</b> — {tt('audit.rules.analysis')}
                    </li>
                    <li>
                      <b>{tt('audit.axis.directives')}</b> — {tt('audit.rules.directives')}
                    </li>
                    <li>
                      <b>{tt('audit.axis.technical')}</b> — {tt('audit.rules.technical')}
                    </li>
                  </ol>
                  <p>{tt('audit.rules.bands')}</p>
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

      <FixDialog
        preview={fix?.preview ?? null}
        siteId={siteId}
        pageId={fix?.pageId ?? ''}
        version={fix?.version ?? null}
        onClose={() => setFix(null)}
        onApplied={() => void query.refetch()}
      />
    </div>
  )
}
