/**
 * Image Optimization Studio — the `/images` section.
 *
 * A workspace, not a table dump: a toolbar with the website/page/severity/check/format/alt
 * filters and a text search (all of them the server's own query parameters), a windowed grid or
 * list of the library, a contextual details sheet for one image, and a bulk queue that measures
 * and writes file by file.
 *
 * The screen contributes no verdict of its own. Byte counts, dimensions, formats, states and
 * percentages all arrive from `GET /api/v1/images`, `POST /api/v1/images/optimise` and
 * `POST /api/v1/images/optimise/apply`; a check the server could not run is shown as "not checked"
 * rather than passing, and a refusal is shown with the server's code and message.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Database, LayoutGrid, List, RefreshCw, ScanSearch, Share2, Trash2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { toApiFailure } from '@/lib/api'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { fetchImages, scanImages } from './api'
import { checkLabel, formatBytes } from './format'
import { useImageT } from './messages'
import { LibraryView, type LibraryViewMode } from './grid'
import { DetailsSheet } from './details-sheet'
import { BulkQueue } from './bulk-queue'
import { BackupsDialog } from './backups-dialog'

type Filters = {
  text: string
  severity: string
  check: string
  format: string
  alt: string
  sort: string
  page: string
}

const EMPTY_FILTERS: Filters = { text: '', severity: 'all', check: 'all', format: 'all', alt: 'all', sort: 'severity', page: 'all' }

export function ImagesFeature() {
  const { lang, t } = useI18n()
  const tt = useImageT()
  const { siteId, site, sites, setSiteId } = useSiteContext()

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [debounced, setDebounced] = useState('')
  const [view, setView] = useState<LibraryViewMode>('grid')
  const [selected, setSelected] = useState<string[]>([])
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [queueOpen, setQueueOpen] = useState(false)
  const [backupsOpen, setBackupsOpen] = useState(false)
  const [scanState, setScanState] = useState<{
    state: 'idle' | 'running' | 'done' | 'denied' | 'no_root'
    updated?: number
    unchanged?: number
    code?: string
  }>({ state: 'idle' })

  // Only the text box hits the server per keystroke; it is debounced so a typed word is one request.
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(filters.text.trim()), 300)
    return () => clearTimeout(timer)
  }, [filters.text])

  const query = useQuery({
    queryKey: ['images', siteId || 'none', { ...filters, text: debounced }],
    queryFn: () =>
      fetchImages(siteId as string, {
        severity: filters.severity,
        check: filters.check === 'all' ? '' : filters.check,
        // a check filter asks "show me this check", so any state of it is listed
        state: 'any',
        format: filters.format,
        alt: filters.alt,
        sort: filters.sort,
        page: filters.page === 'all' ? '' : filters.page,
        q: debounced,
        limit: 500,
      }),
    enabled: Boolean(siteId),
    retry: (count, error) => {
      const status = toApiFailure(error).status
      if (status === 401 || status === 403 || status === 404) return false
      return count < 2
    },
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })

  const rows = useMemo(() => query.data?.rows ?? [], [query.data])
  const totals = query.data?.totals
  const capability = query.data?.capability
  const selectedRows = useMemo(() => rows.filter((row) => selected.includes(row.key)), [rows, selected])
  const openRow = useMemo(() => rows.find((row) => row.key === openKey) ?? null, [rows, openKey])
  const sharedCount = useMemo(() => rows.filter((row) => row.references.length > 0).length, [rows])
  const filtered =
    filters.severity !== 'all' ||
    filters.check !== 'all' ||
    filters.format !== 'all' ||
    filters.alt !== 'all' ||
    filters.page !== 'all' ||
    debounced !== ''

  const scan = async () => {
    setScanState({ state: 'running' })
    try {
      const result = await scanImages(siteId as string)
      if (result.state === 'no_root') setScanState({ state: 'no_root' })
      else setScanState({ state: 'done', updated: result.updated, unchanged: result.unchanged })
      void query.refetch()
    } catch (error) {
      const failure = toApiFailure(error)
      setScanState({ state: failure.status === 403 ? 'denied' : 'no_root', code: failure.code })
    }
  }

  const toggleSelect = (key: string) =>
    setSelected((keys) => (keys.includes(key) ? keys.filter((one) => one !== key) : [...keys, key]))

  return (
    <div className='grid min-w-0 gap-4' data-testid='images-studio'>
      <PageHeader
        title={tt('img.title')}
        description={
          <span className='flex flex-wrap items-center gap-2'>
            {tt('imgx.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{tt('img.endpoint')}</bdi>
            </span>
          </span>
        }
        actions={
          <div className='flex flex-wrap items-center gap-2'>
            <div className='flex items-center rounded-md border p-0.5' role='group' aria-label={tt('imgx.view.label')}>
              <Button
                size='sm'
                variant={view === 'grid' ? 'secondary' : 'ghost'}
                onClick={() => setView('grid')}
                aria-pressed={view === 'grid'}
                data-testid='images-view-grid'
              >
                <LayoutGrid className='size-3' aria-hidden='true' />
                <span className='sr-only'>{tt('imgx.view.grid')}</span>
              </Button>
              <Button
                size='sm'
                variant={view === 'list' ? 'secondary' : 'ghost'}
                onClick={() => setView('list')}
                aria-pressed={view === 'list'}
                data-testid='images-view-list'
              >
                <List className='size-3' aria-hidden='true' />
                <span className='sr-only'>{tt('imgx.view.list')}</span>
              </Button>
            </div>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void scan()}
              disabled={scanState.state === 'running' || !query.data?.root.known}
              data-testid='images-scan'
            >
              <ScanSearch className='size-3' aria-hidden='true' />
              {scanState.state === 'running' ? tt('img.scan.running') : tt('img.scan.button')}
            </Button>
            <Button size='sm' variant='ghost' onClick={() => setBackupsOpen(true)} data-testid='images-backups'>
              {tt('img.back.title')}
            </Button>
            <Button size='sm' variant='ghost' onClick={() => void query.refetch()} disabled={query.isFetching} data-testid='images-refresh'>
              <RefreshCw className={query.isFetching ? 'size-3 animate-spin' : 'size-3'} aria-hidden='true' />
              {tt('img.refresh')}
            </Button>
          </div>
        }
      />

      {scanState.state === 'done' ? (
        <p className='text-[11px] text-status-good' data-testid='images-scan-result'>
          {tt('img.scan.done', { updated: scanState.updated ?? 0, unchanged: scanState.unchanged ?? 0 })}
        </p>
      ) : null}
      {scanState.state === 'denied' ? <p className='text-[11px] text-status-warning'>{tt('img.scan.denied')}</p> : null}
      {scanState.state === 'no_root' ? (
        <p className='text-[11px] text-status-warning'>
          {tt('img.scan.noRoot')} {scanState.code ? '(' + scanState.code + ')' : ''}
        </p>
      ) : null}

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={tt('img.sitesNone')} />
      ) : query.error ? (
        <ErrorPanel error={query.error} title={tt('img.err.title')} onRetry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <LoadingPanel rows={6} label={tt('imgx.loading')} />
      ) : query.data ? (
        <>
          {/* ---- toolbar: every filter below is the server's own query parameter ---- */}
          <section className='grid min-w-0 gap-2 rounded-xl border bg-card p-2' aria-label={tt('img.filter.search')}>
            <div className='flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center'>
              <div className='relative min-w-0 flex-1 lg:max-w-xs'>
                <Input
                  value={filters.text}
                  onChange={(event) => setFilters((current) => ({ ...current, text: event.target.value }))}
                  placeholder={tt('img.filter.search')}
                  aria-label={tt('img.filter.search')}
                  className='h-9'
                  data-testid='images-filter'
                />
              </div>

              <Select
                value={siteId || ''}
                onValueChange={(value) => {
                  setSiteId(value)
                  setSelected([])
                  setOpenKey(null)
                }}
              >
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={t('common.site')} data-testid='images-site-filter'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((one) => (
                    <SelectItem key={one.id} value={one.id}>
                      {one.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={filters.page} onValueChange={(value) => setFilters((current) => ({ ...current, page: value }))}>
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('imgx.page')} data-testid='images-page-filter'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{tt('imgx.pageAll')}</SelectItem>
                  {query.data.pages.map((page) => (
                    <SelectItem key={page.url} value={page.url}>
                      {page.title || pathOf(page.url) || page.url}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={filters.severity} onValueChange={(value) => setFilters((current) => ({ ...current, severity: value }))}>
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.severity')} data-testid='images-filter-severity'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{tt('img.filter.allSeverities')}</SelectItem>
                  <SelectItem value='problem'>{tt('img.filter.problems')}</SelectItem>
                  <SelectItem value='unknown'>{tt('img.filter.unknown')}</SelectItem>
                  <SelectItem value='ok'>{tt('img.filter.ok')}</SelectItem>
                  <SelectItem value='not-applicable'>{tt('img.filter.na')}</SelectItem>
                </SelectContent>
              </Select>

              <Select value={filters.check} onValueChange={(value) => setFilters((current) => ({ ...current, check: value }))}>
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.check')} data-testid='images-filter-check'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {tt('img.filter.check')}: {tt('img.filter.any')}
                  </SelectItem>
                  {query.data.assessmentIds.map((id) => (
                    <SelectItem key={id} value={id}>
                      {checkLabel(tt, id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={filters.alt} onValueChange={(value) => setFilters((current) => ({ ...current, alt: value }))}>
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.alt')} data-testid='images-filter-alt'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {tt('img.filter.alt')}: {tt('img.filter.any')}
                  </SelectItem>
                  <SelectItem value='missing'>{tt('img.filter.altMissing')}</SelectItem>
                  <SelectItem value='empty'>{tt('img.filter.altEmpty')}</SelectItem>
                  <SelectItem value='duplicate'>{tt('img.filter.altDuplicate')}</SelectItem>
                  <SelectItem value='generic'>{tt('img.filter.altGeneric')}</SelectItem>
                </SelectContent>
              </Select>

              <Select value={filters.format} onValueChange={(value) => setFilters((current) => ({ ...current, format: value }))}>
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.format')} data-testid='images-filter-format'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {tt('img.filter.format')}: {tt('img.filter.any')}
                  </SelectItem>
                  {['png', 'jpeg', 'webp', 'avif', 'gif', 'svg'].map((value) => (
                    <SelectItem key={value} value={value}>
                      <bdi dir='ltr'>{value}</bdi>
                    </SelectItem>
                  ))}
                  <SelectItem value='none'>{tt('img.filter.noFile')}</SelectItem>
                </SelectContent>
              </Select>

              <Select value={filters.sort} onValueChange={(value) => setFilters((current) => ({ ...current, sort: value }))}>
                <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.sort.label')} data-testid='images-sort'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='severity'>{tt('img.sort.severity')}</SelectItem>
                  <SelectItem value='size'>{tt('img.sort.size')}</SelectItem>
                  <SelectItem value='src'>{tt('img.sort.src')}</SelectItem>
                  <SelectItem value='page'>{tt('img.sort.page')}</SelectItem>
                </SelectContent>
              </Select>

              {filtered ? (
                <Button size='sm' variant='ghost' onClick={() => setFilters(EMPTY_FILTERS)} data-testid='images-clear-filters'>
                  <Trash2 className='size-3' aria-hidden='true' />
                  {tt('imgx.clear')}
                </Button>
              ) : null}
            </div>

            <div className='flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground'>
              <span className='tabular-nums' data-testid='images-count'>
                {tt('imgx.count', { n: formatNumber(rows.length, lang), total: formatNumber(totals?.images ?? 0, lang) })}
              </span>
              <span aria-hidden='true'>·</span>
              <span className='min-w-0 truncate'>
                {site?.name || siteId} · {formatBytes(totals?.uniqueBytes ?? 0, lang)}
              </span>
              {selected.length ? (
                <span className='flex flex-wrap items-center gap-1 text-foreground' data-testid='images-selection'>
                  <Badge variant='secondary' className='text-[10px]'>
                    {tt('imgx.selected', { n: selected.length })}
                  </Badge>
                  <Button size='sm' onClick={() => setQueueOpen(true)} data-testid='images-bulk-start'>
                    {tt('imgx.bulkStart', { n: selectedRows.length })}
                  </Button>
                  <Button size='sm' variant='ghost' onClick={() => setSelected([])}>
                    {tt('img.bulk.clear')}
                  </Button>
                </span>
              ) : null}
            </div>
          </section>

          {capability && !capability.canOptimise ? (
            <section className='rounded-xl border border-dashed p-3 text-sm' data-testid='images-capability'>
              <p className='font-medium text-status-warning'>{tt('img.cap.missing', { reason: capability.reason || 'unknown' })}</p>
              <p className='mt-1 text-[11px] text-muted-foreground'>{tt('img.cap.none')}</p>
            </section>
          ) : null}

          <div className='grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6'>
            <StatCard
              label={tt('img.stat.images')}
              value={formatNumber(totals?.images ?? 0, lang)}
              hint={totals ? tt('img.stat.hint.pages', { pages: formatNumber(totals.pages, lang) }) : undefined}
            />
            <StatCard label={tt('img.stat.files')} value={formatNumber(totals?.uniqueFiles ?? 0, lang)} hint={tt('img.stat.hint.files')} />
            <StatCard
              label={tt('img.stat.bytes')}
              value={formatBytes(totals?.uniqueBytes ?? 0, lang)}
              hint={totals?.heaviest ? formatBytes(totals.heaviest.bytes, lang) : undefined}
            />
            <StatCard
              label={tt('img.stat.problems')}
              value={formatNumber(totals?.imagesWithProblems ?? 0, lang)}
              hint={totals ? tt('img.stat.hint.problems', { total: formatNumber(totals.images, lang) }) : undefined}
            />
            <StatCard label={tt('img.stat.oversized')} value={formatNumber(totals?.oversize ?? 0, lang)} hint={formatBytes(300 * 1024, lang)} />
            <StatCard label={tt('img.stat.missingAlt')} value={formatNumber(totals?.missingAlt ?? 0, lang)} hint={tt('img.stat.hint.decorative')} />
          </div>

          {totals && totals.images === 0 ? (
            <EmptyPanel title={tt('img.empty')} body={tt('img.emptyBody')} />
          ) : rows.length === 0 ? (
            <EmptyPanel title={tt('img.noMatch')} body={tt('imgx.noMatchClear')} />
          ) : (
            <section className='min-w-0 rounded-xl border bg-card p-2' aria-label={tt('img.title')}>
              <LibraryView
                rows={rows}
                siteId={siteId as string}
                lang={lang}
                view={view}
                selected={selected}
                onToggleSelect={toggleSelect}
                onOpen={setOpenKey}
              />
              <footer className='mt-2 grid gap-1 px-1 text-[10px] text-muted-foreground'>
                <p className='flex flex-wrap gap-1'>
                  <span>
                    {tt('img.pages')}: {formatNumber(query.data.pages.length, lang)}
                  </span>
                  <span aria-hidden='true'>·</span>
                  <span>
                    {tt('img.pages.record')}: {formatNumber(query.data.sources.record, lang)}
                  </span>
                  <span aria-hidden='true'>·</span>
                  <span>
                    {tt('img.pages.html')}: {formatNumber(query.data.sources.html, lang)}
                  </span>
                  <span aria-hidden='true'>·</span>
                  <span>
                    {tt('img.root')}:{' '}
                    <bdi dir='ltr'>{query.data.root.known ? query.data.root.name || '—' : t('common.none')}</bdi>
                  </span>
                </p>
                {sharedCount ? (
                  <p className='flex items-center gap-1'>
                    <Share2 className='size-2.5' aria-hidden='true' />
                    {tt('imgx.shared', { n: sharedCount })}
                  </p>
                ) : null}
              </footer>
            </section>
          )}
        </>
      ) : null}

      <DetailsSheet
        row={openRow}
        siteId={siteId as string}
        baseUrl={query.data?.baseUrl ?? null}
        capability={capability}
        onClose={() => setOpenKey(null)}
        onChanged={() => void query.refetch()}
      />

      {siteId && queueOpen ? (
        <BulkQueue
          open={queueOpen}
          siteId={siteId}
          baseUrl={query.data?.baseUrl ?? null}
          rows={selectedRows}
          capability={capability}
          onClose={() => setQueueOpen(false)}
          onApplied={() => void query.refetch()}
        />
      ) : null}

      {siteId && backupsOpen ? (
        <BackupsDialog siteId={siteId} open onOpenChange={setBackupsOpen} onRestored={() => void query.refetch()} />
      ) : null}
    </div>
  )
}
