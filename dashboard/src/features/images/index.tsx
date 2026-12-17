/**
 * Image SEO — the website-wide image audit.
 *
 * One row per image occurrence from `GET /api/v1/images`: the stored page's image list (or its page
 * file when the record has not been scanned yet), the real bytes and intrinsic size read from the
 * file, and the eleven deterministic checks. The screen adds no verdict of its own: states, byte
 * counts and percentages arrive from the server, and a check the server could not run is shown as
 * "not checked" instead of passing.
 *
 * Optimisation is always preview-then-confirm: the dialog measures with the server, shows the real
 * before/after bytes, and only then offers to write — behind a backup the server verifies.
 */
import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Database, ImageOff, RefreshCw, ScanSearch } from 'lucide-react'
import type { Lang } from '@/i18n/messages'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { PageHeader, StatCard } from '@/components/page-header'
import { EmptyPanel, ErrorPanel, LoadingPanel } from '@/components/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatDateTime, formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { fetchImages, imageUrl, scanImages, type ImageRow, type ImagesAudit } from './api'
import { useImageT, type ImageKey } from './messages'
import { BADGE_VARIANT, TONE, checkLabel, formatBytes } from './format'
import { OptimiseDialog } from './optimise-dialog'
import { BackupsDialog } from './backups-dialog'

export function ImagesFeature() {
  const { lang, t } = useI18n()
  const tt = useImageT()
  const { siteId, site } = useSiteContext()

  const [text, setText] = useState('')
  const [severity, setSeverity] = useState('all')
  const [check, setCheck] = useState('all')
  const [format, setFormat] = useState('all')
  const [alt, setAlt] = useState('all')
  const [sort, setSort] = useState('severity')
  const [open, setOpen] = useState<string[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [optimiseRows, setOptimiseRows] = useState<ImageRow[] | null>(null)
  const [backupsOpen, setBackupsOpen] = useState(false)

  const query = useQuery({
    queryKey: ['images', siteId || 'none', { severity, check, format, alt, sort }],
    queryFn: () =>
      fetchImages(siteId as string, {
        severity,
        check: check === 'all' ? '' : check,
        state: 'problem',
        format,
        alt,
        sort,
        limit: 500,
      }),
    enabled: !!siteId,
    retry: (count, error) => {
      const status = (error as { response?: { status?: number } })?.response?.status
      if (status === 401 || status === 403 || status === 404) return false
      return count < 2
    },
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })

  const rows = useMemo(() => query.data?.rows ?? [], [query.data])
  const needle = text.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (!needle) return rows
    return rows.filter((row) =>
      [row.src, row.alt || '', row.pageUrl, row.pageTitle || '', row.keyphrase || '', row.file?.rel || '']
        .join(' ')
        .toLowerCase()
        .includes(needle),
    )
  }, [rows, needle])

  const totals = query.data?.totals
  const capability = query.data?.capability
  const checkOptions = query.data?.assessmentIds ?? []
  const selectedRows = rows.filter((row) => selected.includes(row.key))

  return (
    <div className='grid gap-5'>
      <PageHeader
        title={tt('img.title')}
        description={
          <span className='inline-flex flex-wrap items-center gap-2'>
            {tt('img.subtitle')}
            <span className='inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]'>
              <Database className='size-3' aria-hidden='true' />
              <bdi dir='ltr'>{tt('img.endpoint')}</bdi>
            </span>
          </span>
        }
      />

      {!siteId ? (
        <EmptyPanel title={t('pages.selectSite')} body={tt('img.sitesNone')} />
      ) : query.error ? (
        <ErrorPanel error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <LoadingPanel rows={6} />
      ) : query.data ? (
        <ImagesBody
          audit={query.data}
          rows={filtered}
          lang={lang}
          siteId={siteId}
          siteName={site?.name}
          isFetching={query.isFetching}
          onRefresh={() => void query.refetch()}
          filters={{ text, severity, check, format, alt, sort }}
          setText={setText}
          setSeverity={setSeverity}
          setCheck={setCheck}
          setFormat={setFormat}
          setAlt={setAlt}
          setSort={setSort}
          checkOptions={checkOptions}
          totals={totals}
          capability={capability}
          open={open}
          setOpen={setOpen}
          selected={selected}
          setSelected={setSelected}
          onOptimise={(rowsToOptimise) => setOptimiseRows(rowsToOptimise)}
          onBackups={() => setBackupsOpen(true)}
          selectedRows={selectedRows}
        />
      ) : null}

      {optimiseRows && siteId ? (
        <OptimiseDialog
          key={optimiseRows.map((row) => row.key).join(',')}
          siteId={siteId}
          rows={optimiseRows}
          open
          onOpenChange={(next) => { if (!next) setOptimiseRows(null) }}
          onApplied={() => { setSelected([]); void query.refetch() }}
        />
      ) : null}

      {backupsOpen && siteId ? (
        <BackupsDialog siteId={siteId} open onOpenChange={setBackupsOpen} onRestored={() => void query.refetch()} />
      ) : null}
    </div>
  )
}

type BodyProps = {
  audit: ImagesAudit
  rows: ImageRow[]
  lang: Lang
  siteId: string
  siteName: string | undefined
  isFetching: boolean
  onRefresh: () => void
  filters: { text: string; severity: string; check: string; format: string; alt: string; sort: string }
  setText: (value: string) => void
  setSeverity: (value: string) => void
  setCheck: (value: string) => void
  setFormat: (value: string) => void
  setAlt: (value: string) => void
  setSort: (value: string) => void
  checkOptions: string[]
  totals: ImagesAudit['totals'] | undefined
  capability: ImagesAudit['capability'] | undefined
  open: string[]
  setOpen: (value: string[] | ((prev: string[]) => string[])) => void
  selected: string[]
  setSelected: (value: string[] | ((prev: string[]) => string[])) => void
  selectedRows: ImageRow[]
  onOptimise: (rows: ImageRow[]) => void
  onBackups: () => void
}

function ImagesBody({
  audit, rows, lang, siteId, siteName, isFetching, onRefresh, filters, setText, setSeverity, setCheck,
  setFormat, setAlt, setSort, checkOptions, totals, capability, open, setOpen, selected, setSelected,
  selectedRows, onOptimise, onBackups,
}: BodyProps) {
  const { t } = useI18n()
  const tt = useImageT()
  const [scanState, setScanState] = useState<{ state: 'idle' | 'running' | 'done' | 'denied' | 'no_root'; updated?: number; unchanged?: number }>({ state: 'idle' })

  const scan = async () => {
    setScanState({ state: 'running' })
    try {
      const result = await scanImages(siteId)
      if (result.state === 'no_root') setScanState({ state: 'no_root' })
      else setScanState({ state: 'done', updated: result.updated, unchanged: result.unchanged })
      onRefresh()
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status
      setScanState({ state: status === 403 ? 'denied' : 'no_root' })
    }
  }

  const allSelected = rows.length > 0 && rows.every((row) => selected.includes(row.key))

  return (
    <>
      {capability && !capability.canOptimise ? (
        <section className='rounded-xl border border-dashed p-4 text-sm'>
          <p className='font-medium text-status-warning'>{tt('img.cap.missing', { reason: capability.reason || 'unknown' })}</p>
          <p className='mt-1 text-xs text-muted-foreground'>{tt('img.cap.none')}</p>
          {capability.recommendations.length ? (
            <div className='mt-2'>
              <p className='text-xs font-medium'>{tt('img.cap.recommendations')}</p>
              <ul className='mt-1 grid list-disc gap-1 ps-5 text-xs text-muted-foreground'>
                {capability.recommendations.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </div>
          ) : null}
        </section>
      ) : capability ? (
        <p className='text-[11px] text-muted-foreground'>
          {tt('img.cap.installed', { version: capability.sharp.version || '—', vips: capability.sharp.vips || '—' })}
        </p>
      ) : null}

      {audit.sources.record === 0 && audit.totals.images > 0 ? (
        <section className='grid gap-2 rounded-xl border bg-muted/30 p-4'>
          <p className='text-sm font-medium'>{tt('img.scan.title')}</p>
          <p className='text-xs text-muted-foreground'>{tt('img.scan.body')}</p>
          <div className='flex flex-wrap items-center gap-2'>
            <Button size='sm' variant='outline' onClick={() => void scan()} disabled={scanState.state === 'running' || !audit.root.known}>
              <ScanSearch className='size-3' aria-hidden='true' />
              {scanState.state === 'running' ? tt('img.scan.running') : tt('img.scan.button')}
            </Button>
            {!audit.root.known ? <span className='text-[11px] text-muted-foreground'>{tt('img.scan.noRoot')}</span> : null}
            {scanState.state === 'done' ? (
              <span className='text-[11px] text-status-good'>{tt('img.scan.done', { updated: scanState.updated ?? 0, unchanged: scanState.unchanged ?? 0 })}</span>
            ) : null}
            {scanState.state === 'denied' ? <span className='text-[11px] text-status-warning'>{tt('img.scan.denied')}</span> : null}
            {scanState.state === 'no_root' ? <span className='text-[11px] text-status-warning'>{tt('img.scan.noRoot')}</span> : null}
          </div>
        </section>
      ) : null}

      <div className='grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6'>
        <StatCard
          label={tt('img.stat.images')}
          value={formatNumber(totals?.images ?? 0, lang)}
          hint={totals ? tt('img.stat.hint.pages', { pages: formatNumber(totals.pages, lang) }) : siteName}
        />
        <StatCard
          label={tt('img.stat.files')}
          value={formatNumber(totals?.uniqueFiles ?? 0, lang)}
          hint={tt('img.stat.hint.files')}
        />
        <StatCard label={tt('img.stat.bytes')} value={formatBytes(totals?.uniqueBytes ?? 0, lang)} hint={totals?.heaviest ? formatBytes(totals.heaviest.bytes, lang) + ' · ' + pathOf(totals.heaviest.src) : undefined} />
        <StatCard
          label={tt('img.stat.problems')}
          value={formatNumber(totals?.imagesWithProblems ?? 0, lang)}
          hint={totals ? tt('img.stat.hint.problems', { total: formatNumber(totals.images, lang) }) : undefined}
        />
        <StatCard label={tt('img.stat.oversized')} value={formatNumber(totals?.oversize ?? 0, lang)} hint={formatBytes(300 * 1024, lang)} />
        <StatCard
          label={tt('img.stat.decorative')}
          value={formatNumber(totals?.decorative ?? 0, lang)}
          hint={tt('img.stat.hint.decorative')}
        />
      </div>

      {audit.totals.images === 0 ? (
        <EmptyPanel title={tt('img.empty')} body={tt('img.emptyBody')} />
      ) : (
        <section className='min-w-0 overflow-hidden rounded-xl border bg-card'>
          <div className='flex flex-col gap-2 border-b p-3 lg:flex-row lg:flex-wrap lg:items-center'>
            <div className='relative min-w-0 flex-1 lg:max-w-xs'>
              <Input
                value={filters.text}
                onChange={(event) => setText(event.target.value)}
                placeholder={tt('img.filter.search')}
                aria-label={tt('img.filter.search')}
                className='h-9'
                data-testid='images-filter'
              />
            </div>

            <Select value={filters.severity} onValueChange={setSeverity}>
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

            <Select value={filters.check} onValueChange={setCheck}>
              <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.check')} data-testid='images-filter-check'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='all'>{tt('img.filter.check')}: {tt('img.filter.any')}</SelectItem>
                {checkOptions.map((id) => (
                  <SelectItem key={id} value={id}>
                    {checkLabel(tt, id)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={filters.alt} onValueChange={setAlt}>
              <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.alt')} data-testid='images-filter-alt'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='all'>{tt('img.filter.alt')}: {tt('img.filter.any')}</SelectItem>
                <SelectItem value='missing'>{tt('img.filter.altMissing')}</SelectItem>
                <SelectItem value='empty'>{tt('img.filter.altEmpty')}</SelectItem>
                <SelectItem value='duplicate'>{tt('img.filter.altDuplicate')}</SelectItem>
                <SelectItem value='generic'>{tt('img.filter.altGeneric')}</SelectItem>
              </SelectContent>
            </Select>

            <Select value={filters.format} onValueChange={setFormat}>
              <SelectTrigger size='sm' className='w-full sm:w-auto' aria-label={tt('img.filter.format')} data-testid='images-filter-format'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='all'>{tt('img.filter.format')}: {tt('img.filter.any')}</SelectItem>
                {['png', 'jpeg', 'webp', 'avif', 'gif', 'svg'].map((value) => (
                  <SelectItem key={value} value={value}>
                    <bdi dir='ltr'>{value}</bdi>
                  </SelectItem>
                ))}
                <SelectItem value='none'>{tt('img.filter.noFile')}</SelectItem>
              </SelectContent>
            </Select>

            <Select value={filters.sort} onValueChange={setSort}>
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

            <div className='flex flex-wrap items-center gap-2'>
              <Button size='sm' variant='outline' onClick={() => onOptimise(selectedRows)} disabled={!selectedRows.length || !capability?.canOptimise} data-testid='images-bulk'>
                {selectedRows.length ? tt('img.bulk', { n: formatNumber(selectedRows.length, lang) }) : tt('img.bulkNone')}
              </Button>
              {selected.length ? (
                <Button size='sm' variant='ghost' onClick={() => setSelected([])}>
                  {tt('img.bulk.clear')}
                </Button>
              ) : null}
              <Button size='sm' variant='ghost' onClick={onBackups} data-testid='images-backups'>
                {tt('img.back.title')}
              </Button>
              <Button size='sm' variant='ghost' onClick={onRefresh} disabled={isFetching}>
                <RefreshCw className={isFetching ? 'size-3 animate-spin' : 'size-3'} aria-hidden='true' />
                {tt('img.refresh')}
              </Button>
              <span className='text-xs text-muted-foreground tabular-nums'>
                {tt('img.filtered', { n: formatNumber(rows.length, lang), total: formatNumber(audit.totals.images, lang) })}
              </span>
            </div>
          </div>

          {rows.length === 0 ? (
            <div className='p-3'>
              <EmptyPanel title={tt('img.noMatch')} body={tt('img.noMatchBody')} />
            </div>
          ) : (
            <div className='min-w-0 overflow-x-auto'>
              <table className='w-full min-w-[980px] text-sm'>
                <thead className='bg-muted/40 text-xs text-muted-foreground'>
                  <tr>
                    <th className='w-10 px-2 py-2'>
                      <input
                        type='checkbox'
                        aria-label={tt('img.col.select')}
                        checked={allSelected}
                        onChange={(event) =>
                          setSelected(event.target.checked ? rows.map((row) => row.key) : [])
                        }
                      />
                    </th>
                    <th className='px-2 py-2 text-start font-medium'>{tt('img.col.image')}</th>
                    <th className='px-2 py-2 text-start font-medium'>{tt('img.col.page')}</th>
                    <th className='px-2 py-2 text-start font-medium'>{tt('img.col.alt')}</th>
                    <th className='px-2 py-2 text-start font-medium'>{tt('img.col.dimensions')}</th>
                    <th className='px-2 py-2 text-end font-medium'>{tt('img.col.size')}</th>
                    <th className='px-2 py-2 text-start font-medium'>{tt('img.col.state')}</th>
                    <th className='px-2 py-2 text-end font-medium'>
                      <span className='sr-only'>{tt('img.col.details')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const expanded = open.includes(row.key)
                    return (
                      <ImageTableRow
                        key={row.key}
                        row={row}
                        siteId={siteId}
                        lang={lang}
                        expanded={expanded}
                        selected={selected.includes(row.key)}
                        onSelect={() =>
                          setSelected((keys) => (keys.includes(row.key) ? keys.filter((key) => key !== row.key) : [...keys, row.key]))
                        }
                        onToggle={() => setOpen((keys) => (keys.includes(row.key) ? keys.filter((key) => key !== row.key) : [...keys, row.key]))}
                        onOptimise={() => onOptimise([row])}
                      />
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          <footer className='grid gap-1 border-t px-4 py-3 text-[11px] text-muted-foreground'>
            <p>
              {tt('img.pages')}: {formatNumber(audit.pages.length, lang)} ·{' '}
              {tt('img.pages.record')}: {formatNumber(audit.sources.record, lang)} ·{' '}
              {tt('img.pages.html')}: {formatNumber(audit.sources.html, lang)} ·{' '}
              {tt('img.pages.none')}: {formatNumber(audit.sources.none, lang)}
            </p>
            <p>
              {tt('img.root')}: <bdi dir='ltr'>{audit.root.known ? audit.root.name || '—' : t('common.none')}</bdi> ·{' '}
              {tt('img.generated')}: {formatDateTime(audit.generatedAt, lang)}
            </p>
            {audit.limitations.length ? (
              <details className='mt-1'>
                <summary className='cursor-pointer text-xs font-medium'>{tt('img.limitations')}</summary>
                <ul className='mt-1 grid list-disc gap-1 ps-4'>
                  {audit.limitations.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  {Object.entries(audit.sourceDocs).map(([key, value]) => (
                    <li key={key}>
                      <bdi dir='ltr'>{key}</bdi>: {value}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </footer>
        </section>
      )}
    </>
  )
}

function ImageTableRow({
  row, siteId, lang, expanded, selected, onSelect, onToggle, onOptimise,
}: {
  row: ImageRow
  siteId: string
  lang: Lang
  expanded: boolean
  selected: boolean
  onSelect: () => void
  onToggle: () => void
  onOptimise: () => void
}) {
  const tt = useImageT()
  const problems = row.assessments.filter((one) => one.state === 'problem')
  const unknowns = row.assessments.filter((one) => one.state === 'unknown')

  return (
    <>
      <tr className='border-t align-top'>
        <td className='px-2 py-2'>
          <input type='checkbox' aria-label={tt('img.col.select') + ': ' + row.src} checked={selected} onChange={onSelect} />
        </td>
        <td className='px-2 py-2'>
          <div className='flex items-start gap-2'>
            <span className='grid size-12 shrink-0 place-items-center overflow-hidden rounded-md border bg-muted/40'>
              {row.file && !row.file.vector ? (
                <img
                  src={imageUrl(siteId, row.src, 48)}
                  alt=''
                  aria-hidden='true'
                  loading='lazy'
                  width={48}
                  height={48}
                  className='size-12 object-cover'
                />
              ) : (
                <ImageOff className='size-4 text-muted-foreground' aria-hidden='true' />
              )}
            </span>
            <span className='min-w-0'>
              <bdi dir='ltr' className='block max-w-64 truncate font-mono text-[11px]' title={row.src}>
                {row.src}
              </bdi>
              <span className='mt-1 flex flex-wrap items-center gap-1'>
                <Badge variant='outline' className='text-[10px]'>
                  {tt(('img.kind.' + row.kind) as ImageKey)}
                </Badge>
                {row.file ? (
                  <Badge variant='outline' className='text-[10px]'>
                    <bdi dir='ltr'>{row.file.format}</bdi>
                  </Badge>
                ) : row.resolution.kind === 'remote' ? (
                  <Badge variant='outline' className='text-[10px]'>
                    {tt('img.remote')}
                  </Badge>
                ) : null}
                {row.lazy ? (
                  <Badge variant='outline' className='text-[10px]'>
                    lazy
                  </Badge>
                ) : null}
              </span>
            </span>
          </div>
        </td>
        <td className='max-w-56 px-2 py-2'>
          <Link
            to='/pages/$pageId'
            params={{ pageId: row.pageId || '' }}
            search={{ site: siteId }}
            className='block truncate text-xs font-medium hover:underline'
          >
            {row.pageTitle || row.pageUrl}
          </Link>
          <bdi dir='ltr' className='block truncate text-[11px] text-muted-foreground'>
            {pathOf(row.pageUrl) || '—'}
          </bdi>
        </td>
        <td className='max-w-56 px-2 py-2'>
          {row.altMissing ? (
            <span className='text-[11px] text-status-bad'>{tt('img.alt.missing')}</span>
          ) : row.altEmpty ? (
            <span className='text-[11px] text-muted-foreground'>{tt('img.alt.empty')}</span>
          ) : (
            <span className='block text-[11px]' title={row.alt || ''}>
              {row.alt}
            </span>
          )}
        </td>
        <td className='px-2 py-2 text-[11px] tabular-nums'>
          {row.widthAttr || row.heightAttr ? (
            <bdi dir='ltr'>
              {row.widthAttr || '—'}×{row.heightAttr || '—'}
            </bdi>
          ) : (
            <span className='text-muted-foreground'>{tt('img.dim.none')}</span>
          )}
          {row.file && row.file.width ? (
            <span className='block text-[10px] text-muted-foreground tabular-nums'>
              <bdi dir='ltr'>
                {row.file.width}×{row.file.height}
              </bdi>
            </span>
          ) : null}
        </td>
        <td className='px-2 py-2 text-end tabular-nums'>
          {row.file ? formatBytes(row.file.bytes, lang) : <span className='text-[11px] text-muted-foreground'>{tt('img.bytes.unknown')}</span>}
          {row.problems.includes('size') ? (
            <span className='block text-[10px] text-status-bad'>{tt('img.state.problem')}</span>
          ) : null}
        </td>
        <td className='px-2 py-2'>
          <span className={'text-[11px] font-medium ' + TONE[row.severity]}>{tt(('img.state.' + row.severity) as ImageKey)}</span>
          <span className='mt-1 flex flex-wrap gap-1'>
            {problems.slice(0, 3).map((one) => (
              <Badge key={one.id} variant={BADGE_VARIANT.problem} className='text-[10px]'>
                {checkLabel(tt, one.id)}
              </Badge>
            ))}
            {problems.length > 3 ? (
              <Badge variant='outline' className='text-[10px]'>+{problems.length - 3}</Badge>
            ) : null}
            {unknowns.length ? (
              <Badge variant='outline' className='text-[10px] text-muted-foreground'>
                {formatNumber(unknowns.length, lang)} {tt('img.state.unknown')}
              </Badge>
            ) : null}
          </span>
        </td>
        <td className='px-2 py-2 text-end'>
          <Button variant='ghost' size='sm' onClick={onToggle} aria-expanded={expanded} data-testid='images-row-details'>
            {expanded ? tt('img.hide') : tt('img.details')}
            <ChevronDown className={expanded ? 'size-3 rotate-180' : 'size-3'} />
          </Button>
        </td>
      </tr>
      {expanded ? (
        <tr className='border-t bg-muted/20'>
          <td colSpan={8} className='px-3 py-3'>
            <div className='grid gap-4 lg:grid-cols-2'>
              <div className='grid gap-2'>
                <p className='text-xs font-medium'>{tt('img.checks.title', { n: formatNumber(row.assessments.length, lang) })}</p>
                <p className='text-[11px] text-muted-foreground'>{tt('img.checks.note')}</p>
                <ul className='grid gap-1 text-[11px]'>
                  {row.assessments.map((one) => (
                    <li key={one.id} className='grid gap-0.5 border-b border-border/40 pb-1 last:border-0'>
                      <span className='flex flex-wrap items-center gap-2'>
                        <bdi dir='ltr' className='font-mono'>
                          {one.id}
                        </bdi>
                        <Badge variant={BADGE_VARIANT[one.state]} className='text-[10px]'>
                          {tt(('img.state.' + one.state) as ImageKey)}
                        </Badge>
                        <span className='text-muted-foreground'>{checkLabel(tt, one.id)}</span>
                      </span>
                      <span className='text-muted-foreground'>{one.message}</span>
                      {Object.keys(one.evidence || {}).length ? (
                        <details>
                          <summary className='cursor-pointer text-[10px] font-medium'>{tt('img.evidence')}</summary>
                          <pre dir='ltr' className='mt-1 overflow-x-auto rounded bg-background/60 p-2 text-[10px]'>
                            {JSON.stringify(one.evidence, null, 1)}
                          </pre>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
              <div className='grid gap-3 text-[11px]'>
                <div className='grid gap-1'>
                  <p className='text-xs font-medium'>{tt('img.refs.title')}</p>
                  {row.references.length ? (
                    <ul className='grid list-disc gap-1 ps-4 text-muted-foreground'>
                      {row.references.map((reference) => (
                        <li key={reference.url}>
                          <bdi dir='ltr'>{pathOf(reference.url)}</bdi>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className='text-muted-foreground'>{tt('img.refs.none')}</p>
                  )}
                </div>
                <div className='grid gap-1'>
                  <p className='text-xs font-medium'>{tt('img.col.alt')}</p>
                  <p className='text-muted-foreground'>
                    {row.altMissing ? tt('img.alt.missing') : row.altEmpty ? tt('img.alt.empty') : row.alt}
                  </p>
                  {row.keyphrase ? (
                    <p className='text-muted-foreground'>
                      {tt('img.keyphrase')}: <bdi>{row.keyphrase}</bdi>
                    </p>
                  ) : null}
                </div>
                <Button variant='outline' size='sm' onClick={onOptimise}>
                  {tt('img.optimise.one')}
                </Button>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}
