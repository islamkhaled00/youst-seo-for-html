/**
 * The Image Studio details sheet — everything about one image, next to the picture.
 *
 * Five blocks, in the order an editor asks for them:
 *   1. the real bytes (preview, file, format, intrinsic size, weight, path) and their SHA-256;
 *   2. metadata — `alt`, `title`, `caption`, with the server's own answer about writing them;
 *   3. findings — every deterministic check, expandable to its evidence;
 *   4. compression and resize — measure first, then write behind a backup, with real before/after
 *      byte counts, the server's own hashes, and a compare block that hashes the *served* bytes in
 *      the browser so the numbers are checkable instead of credible;
 *   5. the backups this file already has, and putting the original back — verified by comparing the
 *      hash the server restored with the hash of the bytes it now serves.
 *
 * It refuses to pretend in three places, on purpose:
 *   • metadata writes: this build has no image-metadata endpoint. The sheet asks the server, shows
 *     «الحفظ غير متاح في هذه النسخة» with the route, the status and the server's own code, prints
 *     the exact JSON body it would send, and disables the Save button. No fake success, and no
 *     "saved" state that only lives in React;
 *   • shared files: a file more than one page references is listed with every page's URL and is
 *     written only after an explicit confirmation for that file — the server refuses without it
 *     (`ESHARED`), and the refusal is shown instead of being swallowed;
 *   • restores: the bytes are hashed again after the restore and compared with the server's own
 *     checksum; a mismatch is printed as a mismatch.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Hash, Lock, RotateCcw, Save, ScanSearch, Share2, ShieldCheck, Wand2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { toApiFailure } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  applyOptimisation,
  fetchBackups,
  imageUrl,
  metadataPayload,
  previewOptimisation,
  probeImageMetadata,
  restoreImage,
  scanImages,
  writeImageMetadata,
  type ApplyResponse,
  type BackupRow,
  type ImageRow,
  type MetadataProbe,
  type OptimisePlan,
  type Refusal,
  type SharpCapability,
} from './api'
import { readServedBytes, type ServedBytes } from './bytes'
import { BADGE_VARIANT, checkLabel, formatBytes, percentText } from './format'
import { absolutePageUrl } from './urls'
import { useImageT } from './messages'

const FORMAT_ORDER = ['webp', 'avif', 'jpeg', 'png']

function refusalOf(error: unknown): Refusal {
  const response = (error as { response?: { data?: { refused?: Refusal } } })?.response
  if (response?.data?.refused) return response.data.refused
  const failure = toApiFailure(error)
  return { code: failure.code, message: failure.message, detail: null }
}

export function DetailsSheet({
  row,
  siteId,
  baseUrl,
  capability,
  onClose,
  onChanged,
}: {
  row: ImageRow | null
  siteId: string
  /** the website's own base URL, so a shared-file list prints absolute URLs, not bare paths */
  baseUrl: string | null | undefined
  capability: SharpCapability | undefined
  onClose: () => void
  onChanged: () => void
}) {
  const tt = useImageT()
  const { lang } = useI18n()
  return (
    <Sheet open={Boolean(row)} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side='right' className='w-full overflow-y-auto sm:max-w-2xl' data-testid='images-details-sheet'>
        <SheetHeader>
          <SheetTitle className='text-base'>{tt('imgx.sheet.title')}</SheetTitle>
        </SheetHeader>
        {row ? (
          <div className='grid min-w-0 gap-4 pb-6'>
            <FileBlock row={row} siteId={siteId} lang={lang} />
            <MetadataBlock key={row.key} row={row} siteId={siteId} onChanged={onChanged} />
            <FindingsBlock row={row} />
            <OptimiseBlock key={row.key} row={row} siteId={siteId} baseUrl={baseUrl} capability={capability} onChanged={onChanged} />
            <BackupsBlock row={row} siteId={siteId} onChanged={onChanged} />
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

/* ------------------------------------------------------------- served bytes ---- */

/**
 * The bytes the server actually serves for this file, hashed in the browser.
 *
 * Not a substitute for the server's numbers — a second reading of them. `read()` is called again
 * after a write or a restore, which is what turns "restore returns the original" from a claim into
 * two hashes a reader can compare.
 */
function useServedBytes(siteId: string, row: ImageRow) {
  const [data, setData] = useState<ServedBytes | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hasFile = Boolean(row.file)

  const read = useCallback(async () => {
    if (!hasFile) return null
    setBusy(true)
    setError(null)
    try {
      const next = await readServedBytes(siteId, row.src)
      setData(next)
      return next
    } catch (failure) {
      const normal = toApiFailure(failure)
      setError(normal.code + ' · ' + normal.message)
      setData(null)
      return null
    } finally {
      setBusy(false)
    }
  }, [hasFile, siteId, row.src])

  useEffect(() => {
    if (!hasFile) return
    let live = true
    void readServedBytes(siteId, row.src)
      .then((next) => {
        if (live) setData(next)
      })
      .catch((failure) => {
        if (!live) return
        const normal = toApiFailure(failure)
        setError(normal.code + ' · ' + normal.message)
        setData(null)
      })
    return () => {
      live = false
    }
  }, [hasFile, siteId, row.src])

  return { data, error, busy, read }
}

/* ------------------------------------------------------------------- file ---- */

function FileBlock({ row, siteId, lang }: { row: ImageRow; siteId: string; lang: 'ar' | 'en' }) {
  const tt = useImageT()
  const served = useServedBytes(siteId, row)
  return (
    <section className='grid gap-2' data-testid='images-sheet-file'>
      <div className='grid h-48 w-full place-items-center overflow-hidden rounded-lg border bg-muted/40'>
        {row.file && !row.file.vector ? (
          <img src={imageUrl(siteId, row.src, 640)} alt={row.alt || ''} className='max-h-48 w-auto object-contain' />
        ) : (
          <span className='text-[11px] text-muted-foreground'>{tt('imgx.sheet.noFile')}</span>
        )}
      </div>
      <bdi dir='ltr' className='block break-all font-mono text-[11px]' data-testid='images-sheet-src'>
        {row.src}
      </bdi>
      <dl className='grid grid-cols-2 gap-1 text-[11px] text-muted-foreground sm:grid-cols-3'>
        <Fact label='format' value={row.file ? row.file.format : '—'} />
        <Fact label='mime' value={row.file ? row.file.mime : '—'} />
        <Fact label={tt('img.col.size')} value={row.file ? formatBytes(row.file.bytes, lang) : tt('img.bytes.unknown')} />
        <Fact label='intrinsic' value={row.file && row.file.width ? row.file.width + '×' + row.file.height : '—'} />
        <Fact label='declared' value={(row.widthAttr || '—') + '×' + (row.heightAttr || '—')} />
        <Fact label={tt('img.kind.decorative')} value={tt(('img.kind.' + row.kind) as 'img.kind.decorative')} />
      </dl>

      {/* the second reading: bytes and hash of what /api/v1/images/file serves right now */}
      <div className='grid gap-1 rounded-md border border-dashed p-2 text-[11px]' data-testid='images-served-bytes'>
        <p className='flex items-center gap-1 font-medium text-muted-foreground'>
          <Hash className='size-3' aria-hidden='true' />
          {tt('imgx.bytes.served')}
        </p>
        {served.busy && !served.data ? (
          <p className='text-muted-foreground'>{tt('imgx.served.reading')}</p>
        ) : served.error ? (
          <p className='text-status-warning' data-testid='images-served-error'>
            {served.error}
          </p>
        ) : served.data ? (
          <p className='tabular-nums text-muted-foreground' data-testid='images-served-hash' data-sha256={served.data.sha256}>
            {formatBytes(served.data.bytes, lang)} · <bdi dir='ltr'>sha256:{served.data.sha256}</bdi>
          </p>
        ) : (
          <p className='text-muted-foreground'>{tt('imgx.served.none')}</p>
        )}
      </div>

      <p className='text-[11px] text-muted-foreground' data-testid='images-sheet-references'>
        {tt('imgx.sheet.references')}:{' '}
        {row.references.length ? row.references.map((one) => pathOf(one.url) || one.url).join(' · ') : tt('img.refs.none')}
      </p>
    </section>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className='flex min-w-0 items-baseline justify-between gap-1 rounded border bg-card px-1.5 py-1'>
      <dt className='shrink-0 text-muted-foreground/80'>{label}</dt>
      <dd className='min-w-0 truncate text-end'>
        <bdi dir='ltr'>{value}</bdi>
      </dd>
    </div>
  )
}

/* --------------------------------------------------------------- metadata ---- */

function MetadataBlock({ row, siteId, onChanged }: { row: ImageRow; siteId: string; onChanged: () => void }) {
  const tt = useImageT()
  const [alt, setAlt] = useState(row.alt ?? '')
  const [title, setTitle] = useState(row.title ?? '')
  const [caption, setCaption] = useState('')
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanNote, setScanNote] = useState<string | null>(null)

  // The probe runs once per server: it is a question about *this build*, not about the image.
  const probe = useQuery<MetadataProbe>({
    queryKey: ['images-metadata-probe', siteId],
    queryFn: () => probeImageMetadata(siteId),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  })

  // Keyed on the occurrence (`key={row.key}` at the call site): a refetch of the same occurrence
  // keeps what is being typed, and switching occurrence remounts with fresh starting values.
  const verdict = probe.data?.verdict
  const writable = verdict === 'present'
  const dirty = alt !== (row.alt ?? '') || title !== (row.title ?? '') || caption !== ''
  const payload = metadataPayload(siteId, { src: row.src, pageId: row.pageId }, { alt, title, caption })

  const save = async () => {
    setSaving(true)
    setNote(null)
    try {
      const result = await writeImageMetadata(siteId, payload)
      setNote(tt('imgx.meta.saved', { src: result.src }))
      // The refetch is the proof: the values below come back from the server, not from this state.
      onChanged()
    } catch (error) {
      const failure = toApiFailure(error)
      setNote(failure.code + ' · ' + failure.message)
    } finally {
      setSaving(false)
    }
  }

  const rescan = async () => {
    setScanning(true)
    setScanNote(null)
    try {
      const result = await scanImages(siteId)
      setScanNote(
        result.state === 'no_root'
          ? tt('img.scan.noRoot')
          : tt('img.scan.done', { updated: result.updated, unchanged: result.unchanged }),
      )
      onChanged()
    } catch (error) {
      setScanNote(toApiFailure(error).code)
    } finally {
      setScanning(false)
    }
  }

  return (
    <section className='grid gap-2 rounded-xl border bg-card p-3' data-testid='images-sheet-metadata'>
      <h3 className='text-sm font-semibold'>{tt('imgx.sheet.metadata')}</h3>

      <label className='grid gap-1 text-[11px] font-medium'>
        {tt('imgx.field.alt')}
        <Input value={alt} onChange={(event) => setAlt(event.target.value)} disabled={!writable} data-testid='images-metadata-alt' />
      </label>
      <label className='grid gap-1 text-[11px] font-medium'>
        {tt('imgx.field.title')}
        <Input value={title} onChange={(event) => setTitle(event.target.value)} disabled={!writable} data-testid='images-metadata-title' />
      </label>
      <label className='grid gap-1 text-[11px] font-medium'>
        {tt('imgx.field.caption')}
        <Input value={caption} onChange={(event) => setCaption(event.target.value)} disabled={!writable} data-testid='images-metadata-caption' />
      </label>
      <p className='text-[11px] text-muted-foreground'>{tt('imgx.field.captionMissing')}</p>

      {/* The server's answer about the write path, verbatim — and what would be sent. */}
      <div
        className={
          'grid gap-1.5 rounded-md border p-2 text-[11px] ' +
          (verdict === 'present' ? 'border-status-good/50' : 'border-dashed')
        }
        data-testid='images-metadata-capability'
        data-verdict={probe.isLoading ? 'probing' : verdict || 'unknown'}
      >
        {probe.isLoading ? (
          <p className='text-muted-foreground'>{tt('imgx.meta.probing')}</p>
        ) : verdict === 'present' ? (
          <p className='text-status-good'>{tt('imgx.meta.present')}</p>
        ) : verdict === 'blocked' ? (
          <>
            <p className='flex items-center gap-1 font-medium text-status-bad'>
              <Lock className='size-3' aria-hidden='true' />
              {tt('imgx.meta.blocked', { status: probe.data?.status ?? 0, code: probe.data?.code || '—' })}
            </p>
            <p className='text-muted-foreground'>{probe.data?.message}</p>
          </>
        ) : (
          <>
            <p className='flex items-center gap-1 font-medium text-status-warning' data-testid='images-metadata-unavailable'>
              <Lock className='size-3' aria-hidden='true' />
              {tt('imgx.meta.unavailable')}
            </p>
            <p className='text-muted-foreground' data-testid='images-metadata-reason'>
              {tt('imgx.meta.unavailableBody', {
                route: probe.data?.route || 'PUT /api/v1/images/metadata',
                status: probe.data?.status ?? 0,
                code: probe.data?.code || '—',
                message: probe.data?.message || '—',
              })}
            </p>
            <p className='text-[10px] font-medium text-muted-foreground'>{tt('imgx.meta.payload')}</p>
            <pre
              dir='ltr'
              className='overflow-x-auto rounded bg-muted/50 p-1.5 text-[10px]'
              data-testid='images-metadata-payload'
            >
              {JSON.stringify(payload, null, 1)}
            </pre>
          </>
        )}
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <Button size='sm' onClick={() => void save()} disabled={!writable || !dirty || saving} data-testid='images-metadata-save'>
          <Save className='size-3' aria-hidden='true' />
          {saving ? tt('imgx.meta.saving') : tt('imgx.meta.save')}
        </Button>
        <Button size='sm' variant='outline' onClick={() => void rescan()} disabled={scanning} data-testid='images-metadata-rescan'>
          <ScanSearch className='size-3' aria-hidden='true' />
          {scanning ? tt('img.scan.running') : tt('imgx.meta.rescan')}
        </Button>
        {note ? (
          <span className='text-[11px] text-muted-foreground' data-testid='images-metadata-save-note'>
            {note}
          </span>
        ) : null}
        {scanNote ? <span className='text-[11px] text-muted-foreground'>{scanNote}</span> : null}
      </div>
    </section>
  )
}

/* --------------------------------------------------------------- findings ---- */

function FindingsBlock({ row }: { row: ImageRow }) {
  const tt = useImageT()
  const [open, setOpen] = useState<string[]>([])
  const problems = row.assessments.filter((one) => one.state === 'problem')
  return (
    <section className='grid gap-1.5 rounded-xl border bg-card p-3' data-testid='images-sheet-findings'>
      <h3 className='text-sm font-semibold'>
        {tt('imgx.sheet.findings')} · {row.assessments.length}
      </h3>
      <ul className='grid gap-1 text-[11px]'>
        {row.assessments.map((one) => {
          const expanded = open.includes(one.id)
          return (
            <li key={one.id} className='rounded border-b border-border/40 pb-1 last:border-0'>
              <button
                type='button'
                className='flex w-full flex-wrap items-center gap-1.5 text-start'
                onClick={() => setOpen((keys) => (keys.includes(one.id) ? keys.filter((k) => k !== one.id) : [...keys, one.id]))}
                aria-expanded={expanded}
                data-testid='images-finding-toggle'
                data-check={one.id}
                data-state={one.state}
              >
                <Badge variant={BADGE_VARIANT[one.state]} className='text-[10px]'>
                  {tt(('img.state.' + one.state) as 'img.state.ok')}
                </Badge>
                <bdi dir='ltr' className='font-mono text-[10px] text-muted-foreground'>
                  {one.id}
                </bdi>
                <span className='min-w-0 flex-1 truncate'>{checkLabel(tt, one.id)}</span>
              </button>
              {expanded ? (
                <div className='mt-1 grid gap-1 text-muted-foreground'>
                  <p data-testid='images-finding-message'>{one.message}</p>
                  {Object.keys(one.evidence || {}).length ? (
                    <pre dir='ltr' className='overflow-x-auto rounded bg-muted/50 p-1.5 text-[10px]'>
                      {JSON.stringify(one.evidence, null, 1)}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      {problems.length === 0 ? <p className='text-[11px] text-muted-foreground'>{tt('img.state.ok')}</p> : null}
    </section>
  )
}

/* --------------------------------------------------------------- optimise ---- */

/**
 * The confirmation a shared file needs before it is written.
 *
 * It lives in its own dialog because the write is not a checkbox in a form: every page that
 * references the file is listed by absolute URL, and the only way to continue is a button that says
 * what it does. The server refuses the same write without `confirmShared: true` (409 `ESHARED`), so
 * a client that skipped this dialog would get a refusal — not a silent write.
 */
function SharedFileDialog({
  pages,
  baseUrl,
  busy,
  onCancel,
  onConfirm,
}: {
  pages: { pageUrl: string }[]
  baseUrl: string | null | undefined
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const tt = useImageT()
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent className='sm:max-w-lg' data-testid='images-shared-dialog'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <Share2 className='size-4' aria-hidden='true' />
            {tt('imgx.shared.title')}
          </DialogTitle>
          <DialogDescription>{tt('imgx.shared.body', { n: pages.length })}</DialogDescription>
        </DialogHeader>
        <div className='grid gap-1 text-[11px]'>
          <p className='font-medium'>{tt('imgx.shared.pages')}</p>
          <ul className='grid gap-1' data-testid='images-shared-pages'>
            {pages.map((page) => (
              <li key={page.pageUrl} className='min-w-0 rounded border bg-muted/30 px-2 py-1'>
                <bdi dir='ltr' className='block break-all font-mono text-[10px]'>
                  {absolutePageUrl(page.pageUrl, baseUrl)}
                </bdi>
                <span className='text-[10px] text-muted-foreground'>{pathOf(page.pageUrl)}</span>
              </li>
            ))}
          </ul>
        </div>
        <DialogFooter className='flex-wrap gap-2'>
          <Button size='sm' variant='ghost' onClick={onCancel} disabled={busy} data-testid='images-shared-cancel'>
            {tt('imgx.shared.cancel')}
          </Button>
          <Button size='sm' onClick={onConfirm} disabled={busy} data-testid='images-shared-confirm'>
            {busy ? tt('imgx.meta.saving') : tt('imgx.shared.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function OptimiseBlock({
  row,
  siteId,
  baseUrl,
  capability,
  onChanged,
}: {
  row: ImageRow
  siteId: string
  baseUrl: string | null | undefined
  capability: SharpCapability | undefined
  onChanged: () => void
}) {
  const tt = useImageT()
  const { lang } = useI18n()
  const formats = useMemo(() => {
    const available = capability?.formats || []
    const ordered = FORMAT_ORDER.filter((one) => available.includes(one))
    return ordered.length ? ordered : FORMAT_ORDER
  }, [capability])

  const queryClient = useQueryClient()
  const [format, setFormat] = useState('webp')
  const [quality, setQuality] = useState('80')
  const [maxWidth, setMaxWidth] = useState('')
  const [plan, setPlan] = useState<OptimisePlan | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [applied, setApplied] = useState<ApplyResponse['applied'] | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState<'measure' | 'apply' | null>(null)
  const served = useServedBytes(siteId, row)

  // Remounted per occurrence (`key={row.key}`), so plan/refusal/applied start clean.
  const canOptimise = capability?.canOptimise !== false
  const body = {
    src: row.src,
    format,
    quality: Number(quality) || undefined,
    maxWidth: maxWidth ? Number(maxWidth) : undefined,
  }
  const sharedPages = plan?.references.otherPages ?? []

  const measure = async () => {
    setBusy('measure')
    setRefusal(null)
    setApplied(null)
    try {
      const result = await previewOptimisation(siteId, body)
      setPlan(result.plan)
    } catch (error) {
      setPlan(null)
      setRefusal(refusalOf(error))
    } finally {
      setBusy(null)
    }
  }

  const write = async (confirmShared: boolean) => {
    setBusy('apply')
    setRefusal(null)
    try {
      const result = await applyOptimisation(siteId, {
        ...body,
        confirm: true,
        confirmShared: confirmShared || undefined,
      })
      setApplied(result.applied)
      setConfirming(false)
      onChanged()
      // the backups block is already mounted with the pre-write list: it has to read the server
      // again or the write it just made would not be restorable from this sheet
      void queryClient.invalidateQueries({ queryKey: ['images-backups', siteId] })
      // hash the bytes the server now serves: the write's own numbers, checked from outside
      void served.read()
    } catch (error) {
      setRefusal(refusalOf(error))
      // a refused confirmation must not leave the dialog covering the reason it was refused
      setConfirming(false)
    } finally {
      setBusy(null)
    }
  }

  const requestWrite = () => {
    // A file two pages share is never written on one click: the dialog lists them by URL first.
    if (sharedPages.length > 0) {
      setConfirming(true)
      return
    }
    void write(false)
  }

  if (!row.file) {
    return (
      <section className='grid gap-1 rounded-xl border border-dashed p-3 text-[11px] text-muted-foreground' data-testid='images-sheet-optimise'>
        <h3 className='text-sm font-semibold text-foreground'>{tt('imgx.sheet.optimise')}</h3>
        <p>{tt('imgx.sheet.noFile')}</p>
      </section>
    )
  }

  const servedMatchesBefore = Boolean(plan && served.data && served.data.sha256 === plan.sha256.before)
  const servedMatchesAfter = Boolean(plan && served.data && served.data.sha256 === plan.sha256.after)
  /**
   * Which state the compare block is reporting:
   *   before  nothing has been written and the file served is the measured input
   *   after   the write overwrote this file (same path) and the served bytes are the plan's output
   *   kept    the write produced a NEW file; the original bytes are untouched — which is the
   *           honest reading for a conversion, not "nothing happened"
   *   none    the served bytes match neither measurement
   */
  const compareState = servedMatchesBefore
    ? applied
      ? 'kept'
      : 'before'
    : servedMatchesAfter
      ? 'after'
      : 'none'

  return (
    <section className='grid gap-2 rounded-xl border bg-card p-3' data-testid='images-sheet-optimise'>
      <h3 className='text-sm font-semibold'>{tt('imgx.sheet.optimise')}</h3>

      {!canOptimise ? (
        <p className='rounded-md border border-dashed p-2 text-[11px] text-status-warning' data-testid='images-optimise-unavailable'>
          {tt('img.cap.missing', { reason: capability?.reason || 'unknown' })}
        </p>
      ) : null}

      <div className='flex flex-wrap items-end gap-2'>
        <label className='grid gap-1 text-[11px]'>
          {tt('img.opt.format')}
          <select
            value={format}
            onChange={(event) => setFormat(event.target.value)}
            className='h-9 rounded-md border bg-background px-2 text-sm'
            disabled={Boolean(busy)}
            data-testid='images-optimise-format'
          >
            {formats.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className='grid gap-1 text-[11px]'>
          {tt('img.opt.quality')}
          <Input
            value={quality}
            onChange={(event) => setQuality(event.target.value.replace(/[^0-9]/g, ''))}
            inputMode='numeric'
            className='h-9 w-16'
            disabled={Boolean(busy)}
          />
        </label>
        <label className='grid gap-1 text-[11px]'>
          {tt('img.opt.maxWidth')}
          <Input
            value={maxWidth}
            onChange={(event) => setMaxWidth(event.target.value.replace(/[^0-9]/g, ''))}
            placeholder={tt('img.opt.maxWidthPlaceholder')}
            inputMode='numeric'
            className='h-9 w-24'
            disabled={Boolean(busy)}
            data-testid='images-optimise-maxwidth'
          />
        </label>
        <Button size='sm' variant='outline' onClick={() => void measure()} disabled={Boolean(busy)} data-testid='images-optimise-measure'>
          <Wand2 className='size-3' aria-hidden='true' />
          {busy === 'measure' ? tt('img.opt.previewing') : tt('img.opt.preview')}
        </Button>
      </div>
      <p className='text-[10px] text-muted-foreground'>{tt('imgx.opt.formats', { list: formats.join(', ') })}</p>

      {plan ? (
        <>
          <dl className='grid grid-cols-2 gap-1 text-[11px] sm:grid-cols-3' data-testid='images-optimise-plan'>
            <Fact label={tt('img.opt.before')} value={formatBytes(plan.beforeBytes, lang)} />
            <Fact label={tt('img.opt.after')} value={formatBytes(plan.afterBytes, lang)} />
            <Fact label={tt('img.opt.saved')} value={percentText(plan.savedPercent, lang)} />
            <Fact
              label='dimensions'
              value={tt('imgx.opt.dimensions', {
                from: plan.width.from ? plan.width.from + '×' + (plan.height.from ?? '?') : tt('imgx.opt.keep'),
                to: plan.width.to ? plan.width.to + '×' + (plan.height.to ?? '?') : tt('imgx.opt.keep'),
              })}
            />
            <Fact label={tt('img.opt.target')} value={plan.target} />
            <Fact label='path' value={plan.samePath ? tt('imgx.opt.samePath') : tt('imgx.opt.newPath')} />
          </dl>

          {/* compare: the server's measurement next to the bytes it serves, hashed here */}
          <div className='grid gap-1 rounded-md border p-2 text-[11px]' data-testid='images-compare'>
            <p className='font-medium text-muted-foreground'>{tt('imgx.compare.title')}</p>
            <div className='grid gap-0.5 tabular-nums'>
              <p data-testid='images-compare-served' data-sha256={served.data?.sha256 || ''}>
                <span className='text-muted-foreground'>{tt('imgx.compare.now')}: </span>
                {served.data ? formatBytes(served.data.bytes, lang) : '—'} ·{' '}
                <bdi dir='ltr' className='font-mono text-[10px]'>
                  sha256:{served.data?.sha256 || '—'}
                </bdi>
              </p>
              <p data-testid='images-compare-before'>
                <span className='text-muted-foreground'>{tt('imgx.compare.planBefore')}: </span>
                {formatBytes(plan.beforeBytes, lang)} ·{' '}
                <bdi dir='ltr' className='font-mono text-[10px]'>
                  sha256:{plan.sha256.before}
                </bdi>
              </p>
              <p data-testid='images-compare-after'>
                <span className='text-muted-foreground'>{tt('imgx.compare.planAfter')}: </span>
                {formatBytes(plan.afterBytes, lang)} ·{' '}
                <bdi dir='ltr' className='font-mono text-[10px]'>
                  sha256:{plan.sha256.after}
                </bdi>
              </p>
            </div>
            <p
              className={compareState === 'none' ? 'text-muted-foreground' : 'text-status-good'}
              data-testid='images-compare-verdict'
              data-match={compareState}
            >
              {compareState === 'before'
                ? tt('imgx.compare.matchBefore')
                : compareState === 'after'
                  ? tt('imgx.compare.matchAfter')
                  : compareState === 'kept'
                    ? tt('imgx.compare.matchKept', { target: applied?.target || plan?.target || '' })
                    : tt('imgx.compare.unreadable')}
            </p>
          </div>
        </>
      ) : null}

      {plan && !plan.gain ? (
        <p className='rounded border border-dashed p-2 text-[11px] text-status-warning'>{tt('img.opt.noGain')}</p>
      ) : null}
      {plan && plan.htmlUpdateRequired ? (
        <p className='rounded border border-dashed p-2 text-[11px] text-muted-foreground'>{tt('img.opt.convertNote')}</p>
      ) : null}

      {plan && sharedPages.length ? (
        <div className='grid gap-1 rounded-md border border-status-warning/60 p-2 text-[11px]' data-testid='images-optimise-shared'>
          <p className='text-status-warning'>{tt('img.opt.shared', { n: sharedPages.length })}</p>
          <ul className='grid gap-0.5 text-muted-foreground'>
            {sharedPages.map((page, index) => (
              <li key={page.pageUrl + index}>
                <bdi dir='ltr' className='break-all font-mono text-[10px]'>
                  {absolutePageUrl(page.pageUrl, baseUrl)}
                </bdi>
              </li>
            ))}
          </ul>
          <p className='text-muted-foreground'>{tt('img.opt.sharedHint')}</p>
        </div>
      ) : null}

      {refusal ? (
        <div className='grid gap-0.5 rounded-md border border-status-bad/50 p-2 text-[11px]' data-testid='images-optimise-refusal'>
          <p className='font-medium text-status-bad'>{tt('img.opt.refused', { code: refusal.code })}</p>
          <p className='text-muted-foreground'>{refusal.message}</p>
          {refusal.detail && typeof refusal.detail === 'object' && 'otherPages' in (refusal.detail as object) ? (
            <ul className='text-muted-foreground'>
              {((refusal.detail as { otherPages: { pageUrl: string }[] }).otherPages || []).map((page, index) => (
                <li key={index}>
                  <bdi dir='ltr' className='break-all'>
                    {absolutePageUrl(page.pageUrl, baseUrl)}
                  </bdi>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {applied ? (
        <div
          className='grid gap-1 rounded-md border border-status-good/50 p-2 text-[11px]'
          data-testid='images-optimise-applied'
          data-backup={applied.backupId}
          data-before={applied.beforeBytes}
          data-after={applied.afterBytes}
          data-target={applied.target}
        >
          <p className='text-status-good'>
            {tt('img.opt.done', {
              before: formatBytes(applied.beforeBytes, lang),
              after: formatBytes(applied.afterBytes, lang),
              percent: applied.savedPercent ?? 0,
              backup: applied.backupId,
            })}
          </p>
          <p className='tabular-nums text-muted-foreground' data-testid='images-optimise-applied-bytes'>
            {formatBytes(applied.beforeBytes, lang)} → {formatBytes(applied.afterBytes, lang)} ·{' '}
            {tt('imgx.opt.backup', { id: applied.backupId })}
          </p>
          {served.data ? (
            <p className='tabular-nums text-muted-foreground' data-testid='images-optimise-applied-served'>
              {tt('imgx.compare.now')}: {formatBytes(served.data.bytes, lang)} ·{' '}
              <bdi dir='ltr' className='font-mono text-[10px]'>
                sha256:{served.data.sha256}
              </bdi>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className='flex flex-wrap items-center gap-2'>
        <Button
          size='sm'
          onClick={requestWrite}
          // The server refuses a shared file before it looks at the target path, so the button
          // does too: a measured plan and an explicit yes (in the dialog) are both required.
          disabled={Boolean(busy) || !canOptimise || !plan || !plan.gain}
          data-testid='images-optimise-apply'
        >
          {busy === 'apply' ? tt('imgx.meta.saving') : tt('img.opt.confirm')}
        </Button>
        <span className='text-[10px] text-muted-foreground'>{tt('imgx.opt.nothingMeasured')}</span>
      </div>

      {confirming ? (
        <SharedFileDialog
          pages={sharedPages}
          baseUrl={baseUrl}
          busy={busy === 'apply'}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void write(true)}
        />
      ) : null}
    </section>
  )
}

/* ---------------------------------------------------------------- backups ---- */

function BackupsBlock({ row, siteId, onChanged }: { row: ImageRow; siteId: string; onChanged: () => void }) {
  const tt = useImageT()
  const { lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [verified, setVerified] = useState<{ ok: boolean; text: string; sha256: string } | null>(null)
  const served = useServedBytes(siteId, row)
  const backups = useQuery({
    queryKey: ['images-backups', siteId],
    queryFn: () => fetchBackups(siteId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })
  /**
   * The server writes `src`/`target` as paths relative to the website root (`assets/x.png`) while
   * the audit lists the same file with a leading slash (`/assets/x.png`). Comparing the raw strings
   * hid every backup of every file that is not stored at the root; the comparison strips slashes.
   */
  const norm = (value: string | null | undefined) => String(value || '').replace(/^\/+/, '')
  const mine: BackupRow[] = (backups.data?.rows || []).filter(
    (one) => norm(one.src) === norm(row.src) || norm(one.target) === norm(row.src) || norm(one.target) === norm(row.absoluteUrl)
  )

  const restore = async (backup: BackupRow) => {
    setBusy(true)
    setNote(null)
    setVerified(null)
    try {
      const result = await restoreImage(siteId, backup.id)
      setNote(tt('imgx.opt.restored', { src: result.restored.src, id: backup.id }))
      onChanged()
      void backups.refetch()
      // Re-hash the bytes the server now serves and compare with the checksum it reported.
      const now = await served.read()
      if (now) {
        const ok = now.sha256 === result.restored.sha256
        setVerified({
          ok,
          sha256: now.sha256,
          text: ok
            ? tt('imgx.restore.verified', { bytes: formatBytes(now.bytes, lang) })
            : tt('imgx.restore.mismatch', { served: now.sha256, backup: result.restored.sha256 }),
        })
      }
    } catch (error) {
      const failure = toApiFailure(error)
      setNote(failure.code + ' · ' + failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className='grid gap-1.5 rounded-xl border bg-card p-3' data-testid='images-sheet-backups'>
      <h3 className='text-sm font-semibold'>{tt('imgx.sheet.backups')}</h3>
      {backups.isLoading ? (
        <p className='text-[11px] text-muted-foreground'>{tt('imgx.loading')}</p>
      ) : mine.length === 0 ? (
        <p className='text-[11px] text-muted-foreground' data-testid='images-backups-empty'>
          {tt('imgx.opt.noBackups')}
        </p>
      ) : (
        <ul className='grid gap-1 text-[11px]'>
          {mine.map((backup) => (
            <li key={backup.id} className='flex min-w-0 flex-wrap items-center justify-between gap-2 rounded border p-1.5'>
              <span className='min-w-0 grid'>
                <bdi dir='ltr' className='truncate font-mono text-[10px]'>
                  {backup.id}
                </bdi>
                <span className='text-[10px] text-muted-foreground'>
                  {formatDateTime(backup.createdAt, lang)} · {formatBytes(backup.beforeBytes, lang)} → {formatBytes(backup.afterBytes, lang)}
                  {backup.restoredAt ? ' · ' + tt('img.back.already', { when: formatDateTime(backup.restoredAt, lang) }) : ''}
                </span>
              </span>
              <Button size='sm' variant='ghost' onClick={() => void restore(backup)} disabled={busy} data-testid='images-backup-restore'>
                <RotateCcw className='size-3' aria-hidden='true' />
                {tt('imgx.opt.restore')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {note ? <p className='text-[11px] text-muted-foreground' data-testid='images-restore-note'>{note}</p> : null}
      {verified ? (
        <p
          className={'flex items-center gap-1 text-[11px] ' + (verified.ok ? 'text-status-good' : 'text-status-bad')}
          data-testid='images-restore-verified'
          data-ok={verified.ok ? '1' : '0'}
          data-sha256={verified.sha256}
        >
          <ShieldCheck className='size-3' aria-hidden='true' />
          {verified.text}
        </p>
      ) : null}
    </section>
  )
}
