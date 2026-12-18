/**
 * The Image Studio details sheet — everything about one image, next to the picture.
 *
 * Five blocks, in the order an editor asks for them:
 *   1. the real bytes (preview, file, format, intrinsic size, weight, path);
 *   2. metadata — `alt`, `title`, `caption`, with the server's own answer about writing them;
 *   3. findings — every deterministic check, expandable to its evidence;
 *   4. compression and resize — measure first, then write behind a backup, with real before/after;
 *   5. the backups this file already has, and how to put the original back.
 *
 * It refuses to pretend in two places, on purpose:
 *   • metadata writes: this build has no image-metadata endpoint, so the sheet asks the server and
 *     reports its answer verbatim instead of showing a Save button that cannot work;
 *   • shared files: the server refuses an apply that would change a file other pages reference,
 *     and the sheet shows the refusal and the page list rather than quietly confirming for you.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Lock, RotateCcw, Save, ScanSearch, Wand2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { toApiFailure } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  applyOptimisation,
  fetchBackups,
  imageUrl,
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
import { BADGE_VARIANT, checkLabel, formatBytes, percentText } from './format'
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
  capability,
  onClose,
  onChanged,
}: {
  row: ImageRow | null
  siteId: string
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
            <MetadataBlock row={row} siteId={siteId} onChanged={onChanged} />
            <FindingsBlock row={row} />
            <OptimiseBlock row={row} siteId={siteId} capability={capability} onChanged={onChanged} />
            <BackupsBlock row={row} siteId={siteId} onChanged={onChanged} />
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

/* ------------------------------------------------------------------- file ---- */

function FileBlock({ row, siteId, lang }: { row: ImageRow; siteId: string; lang: 'ar' | 'en' }) {
  const tt = useImageT()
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
  const [saved, setSaved] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanNote, setScanNote] = useState<string | null>(null)

  // The probe runs once per image: it is a question about *this server*, not about the image.
  const probe = useQuery<MetadataProbe>({
    queryKey: ['images-metadata-probe', siteId],
    queryFn: () => probeImageMetadata(siteId),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  })

  // Keyed on the file, not on the row object: a refetch must not wipe what is being typed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    setAlt(row.alt ?? '')
    setTitle(row.title ?? '')
    setCaption('')
    setSaved(null)
  }, [row.key])

  const verdict = probe.data?.verdict
  const writable = verdict === 'present'
  const dirty = alt !== (row.alt ?? '') || title !== (row.title ?? '') || caption !== ''

  const save = async () => {
    setSaving(true)
    setSaved(null)
    try {
      await writeImageMetadata(siteId, { src: row.src, alt, title, caption })
      setSaved(tt('imgx.meta.saved', { src: row.src }))
      onChanged()
    } catch (error) {
      const failure = toApiFailure(error)
      setSaved(failure.code + ' · ' + failure.message)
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
        <Input value={caption} onChange={(event) => setCaption(event.target.value)} disabled data-testid='images-metadata-caption' />
      </label>
      <p className='text-[11px] text-muted-foreground'>{tt('imgx.field.captionMissing')}</p>

      {/* The server's answer about the write path, verbatim. */}
      <div
        className={
          'grid gap-1 rounded-md border p-2 text-[11px] ' +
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
          <p className='text-status-bad'>
            {tt('imgx.meta.blocked', { status: probe.data?.status ?? 0, code: probe.data?.code || '—' })}
          </p>
        ) : (
          <>
            <p className='flex items-center gap-1 font-medium text-status-warning'>
              <Lock className='size-3' aria-hidden='true' />
              {tt('imgx.meta.absent')}
            </p>
            <p className='text-muted-foreground'>
              {tt('imgx.meta.absentBody', {
                route: probe.data?.route || 'PUT /api/v1/images/metadata',
                status: probe.data?.status ?? 0,
                code: probe.data?.code || '—',
              })}
            </p>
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
        {saved ? <span className='text-[11px] text-muted-foreground'>{saved}</span> : null}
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

function OptimiseBlock({
  row,
  siteId,
  capability,
  onChanged,
}: {
  row: ImageRow
  siteId: string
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

  const [format, setFormat] = useState('webp')
  const [quality, setQuality] = useState('80')
  const [maxWidth, setMaxWidth] = useState('')
  const [plan, setPlan] = useState<OptimisePlan | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [applied, setApplied] = useState<ApplyResponse['applied'] | null>(null)
  const [confirmShared, setConfirmShared] = useState(false)
  const [busy, setBusy] = useState<'measure' | 'apply' | null>(null)

  useEffect(() => {
    setPlan(null)
    setRefusal(null)
    setApplied(null)
    setConfirmShared(false)
  }, [row.key])

  const canOptimise = capability?.canOptimise !== false
  const body = {
    src: row.src,
    format,
    quality: Number(quality) || undefined,
    maxWidth: maxWidth ? Number(maxWidth) : undefined,
  }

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

  const apply = async () => {
    setBusy('apply')
    setRefusal(null)
    try {
      const result = await applyOptimisation(siteId, {
        ...body,
        confirm: true,
        confirmShared: confirmShared || undefined,
      })
      setApplied(result.applied)
      onChanged()
    } catch (error) {
      setRefusal(refusalOf(error))
    } finally {
      setBusy(null)
    }
  }

  if (!row.file) {
    return (
      <section className='grid gap-1 rounded-xl border border-dashed p-3 text-[11px] text-muted-foreground' data-testid='images-sheet-optimise'>
        <h3 className='text-sm font-semibold text-foreground'>{tt('imgx.sheet.optimise')}</h3>
        <p>{tt('imgx.sheet.noFile')}</p>
      </section>
    )
  }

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
      ) : null}

      {plan && !plan.gain ? (
        <p className='rounded border border-dashed p-2 text-[11px] text-status-warning'>{tt('img.opt.noGain')}</p>
      ) : null}
      {plan && plan.htmlUpdateRequired ? (
        <p className='rounded border border-dashed p-2 text-[11px] text-muted-foreground'>{tt('img.opt.convertNote')}</p>
      ) : null}

      {plan && plan.references.otherPages.length ? (
        <div className='grid gap-1 rounded-md border border-status-warning/60 p-2 text-[11px]' data-testid='images-optimise-shared'>
          <p className='text-status-warning'>{tt('img.opt.shared', { n: plan.references.otherPages.length })}</p>
          <ul className='grid gap-0.5 text-muted-foreground'>
            {plan.references.otherPages.slice(0, 8).map((page, index) => (
              <li key={page.pageUrl + index}>
                <bdi dir='ltr'>{pathOf(page.pageUrl) || page.pageUrl}</bdi>
              </li>
            ))}
          </ul>
          <label className='flex items-center gap-2'>
            <input type='checkbox' checked={confirmShared} onChange={(event) => setConfirmShared(event.target.checked)} />
            {tt('img.opt.sharedConfirm')}
          </label>
        </div>
      ) : null}

      {refusal ? (
        <div className='grid gap-0.5 rounded-md border border-status-bad/50 p-2 text-[11px]' data-testid='images-optimise-refusal'>
          <p className='font-medium text-status-bad'>
            {tt('img.opt.refused', { code: refusal.code })}
          </p>
          <p className='text-muted-foreground'>{refusal.message}</p>
          {refusal.detail && typeof refusal.detail === 'object' && 'otherPages' in (refusal.detail as object) ? (
            <ul className='text-muted-foreground'>
              {((refusal.detail as { otherPages: { pageUrl: string }[] }).otherPages || []).map((page, index) => (
                <li key={index}>
                  <bdi dir='ltr'>{page.pageUrl}</bdi>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {applied ? (
        <div className='grid gap-0.5 rounded-md border border-status-good/50 p-2 text-[11px]' data-testid='images-optimise-applied'>
          <p className='text-status-good'>
            {tt('img.opt.done', {
              before: formatBytes(applied.beforeBytes, lang),
              after: formatBytes(applied.afterBytes, lang),
              percent: applied.savedPercent ?? 0,
              backup: applied.backupId,
            })}
          </p>
        </div>
      ) : null}

      <div className='flex flex-wrap items-center gap-2'>
        <Button
          size='sm'
          onClick={() => void apply()}
          // The server refuses a shared file before it looks at the target path, so the button
          // does too: writing a *new* file from a shared source still needs the same explicit yes.
          disabled={Boolean(busy) || !canOptimise || !plan || !plan.gain || (plan.references.otherPages.length > 0 && !confirmShared)}
          data-testid='images-optimise-apply'
        >
          {tt('img.opt.confirm')}
        </Button>
        <span className='text-[10px] text-muted-foreground'>{tt('imgx.opt.nothingMeasured')}</span>
      </div>
    </section>
  )
}

/* ---------------------------------------------------------------- backups ---- */

function BackupsBlock({ row, siteId, onChanged }: { row: ImageRow; siteId: string; onChanged: () => void }) {
  const tt = useImageT()
  const { lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const backups = useQuery({
    queryKey: ['images-backups', siteId],
    queryFn: () => fetchBackups(siteId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  })
  const mine: BackupRow[] = (backups.data?.rows || []).filter((one) => one.src === row.src || one.target === row.src)

  const restore = async (backup: BackupRow) => {
    setBusy(true)
    setNote(null)
    try {
      const result = await restoreImage(siteId, backup.id)
      setNote(tt('imgx.opt.restored', { src: result.restored.src, id: backup.id }))
      onChanged()
      void backups.refetch()
    } catch (error) {
      setNote(toApiFailure(error).code + ' · ' + toApiFailure(error).message)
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
      {note ? <p className='text-[11px] text-muted-foreground'>{note}</p> : null}
    </section>
  )
}
