/**
 * The bulk optimisation queue.
 *
 * One row per **file** (the library lists occurrences, so the same image used on three pages is
 * three rows — writing it three times would be three backups for one result), each with its own
 * progress and its own outcome:
 *
 *   queued → measuring → measured → writing → written | refused | failed
 *
 * The queue never decides that a refusal is fine. A file other pages reference comes back
 * `ESHARED` with the page list, and only an explicit, per-file "write the shared file anyway"
 * re-runs it with `confirmShared: true`. There is no global "ignore" switch, because a global
 * switch is how a bulk action quietly changes pages nobody looked at.
 */
import { useEffect, useRef, useState } from 'react'
import { Loader2, Share2 } from 'lucide-react'
import { useI18n } from '@/i18n'
import { toApiFailure } from '@/lib/api'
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
  previewOptimisation,
  type ApplyResponse,
  type ImageRow,
  type OptimisePlan,
  type Refusal,
  type SharpCapability,
} from './api'
import { formatBytes, percentText } from './format'
import { absolutePageUrl } from './urls'
import { useImageT, type ImageKey } from './messages'

type ItemState = 'queued' | 'measuring' | 'measured' | 'writing' | 'written' | 'refused' | 'failed'

type Item = {
  key: string
  src: string
  pages: string[]
  occurrences: number
  state: ItemState
  plan?: OptimisePlan
  applied?: ApplyResponse['applied']
  refusal?: Refusal
  /** the operator said, for this file, that the shared write is intended */
  sharedConfirmed?: boolean
}

const FORMAT_ORDER = ['webp', 'avif', 'jpeg', 'png']

function refusalOf(error: unknown): { refusal: Refusal; state: 'refused' | 'failed' } {
  const response = (error as { response?: { data?: { refused?: Refusal; state?: string } } })?.response
  if (response?.data?.refused) return { refusal: response.data.refused, state: 'refused' }
  const failure = toApiFailure(error)
  return { refusal: { code: failure.code, message: failure.message, detail: null }, state: 'failed' }
}

/** One item per file, keeping every page that uses it — that list is what a shared refusal cites. */
export function queueItems(rows: ImageRow[]): Item[] {
  const byFile = new Map<string, Item>()
  for (const row of rows) {
    const existing = byFile.get(row.src)
    if (existing) {
      existing.occurrences += 1
      if (!existing.pages.includes(row.pageUrl)) existing.pages.push(row.pageUrl)
      continue
    }
    byFile.set(row.src, {
      key: row.key,
      src: row.src,
      pages: [row.pageUrl],
      occurrences: 1,
      state: 'queued',
    })
  }
  return [...byFile.values()]
}

export function BulkQueue({
  open,
  siteId,
  baseUrl,
  rows,
  capability,
  onClose,
  onApplied,
}: {
  open: boolean
  siteId: string
  /** the website's base URL: a shared-file list prints absolute page URLs, not bare paths */
  baseUrl: string | null | undefined
  rows: ImageRow[]
  capability: SharpCapability | undefined
  onClose: () => void
  onApplied: () => void
}) {
  const tt = useImageT()
  const { lang } = useI18n()
  const [format, setFormat] = useState('webp')
  const [quality, setQuality] = useState('80')
  const [maxWidth, setMaxWidth] = useState('')
  const [items, setItems] = useState<Item[]>(() => queueItems(rows))
  const [running, setRunning] = useState(false)
  const [finished, setFinished] = useState(false)
  /** the file whose shared-write confirmation is open — one file at a time, on purpose */
  const [sharedFor, setSharedFor] = useState<Item | null>(null)
  const stop = useRef(false)

  // Opening for a new selection rebuilds the queue from that selection, not from the last run.
  // Keyed on the selection's own keys: a refetch after an apply must not wipe the results the
  // operator is reading.
  const selectionKey = rows.map((row) => row.key).join(',')
  useEffect(() => {
    if (!open) return
    setItems(queueItems(rows))
    setFinished(false)
    stop.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rows` is captured for the new selection only
  }, [open, selectionKey])

  const formats = FORMAT_ORDER.filter((one) => (capability?.formats || []).includes(one))
  const orderedFormats = formats.length ? formats : FORMAT_ORDER
  const written = items.filter((item) => item.state === 'written').length
  const refused = items.filter((item) => item.state === 'refused').length
  const failed = items.filter((item) => item.state === 'failed').length
  const done = written + refused + failed
  const total = items.length

  const patch = (key: string, next: Partial<Item>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...next } : item)))

  const runOne = async (item: Item) => {
    const body = {
      src: item.src,
      format,
      quality: Number(quality) || undefined,
      maxWidth: maxWidth ? Number(maxWidth) : undefined,
    }
    patch(item.key, { state: 'measuring', refusal: undefined, applied: undefined, plan: undefined })
    let plan: OptimisePlan
    try {
      const preview = await previewOptimisation(siteId, body)
      plan = preview.plan
      patch(item.key, { state: 'measured', plan })
    } catch (error) {
      const { refusal, state } = refusalOf(error)
      patch(item.key, { state, refusal })
      return
    }
    patch(item.key, { state: 'writing' })
    try {
      const result = await applyOptimisation(siteId, {
        ...body,
        confirm: true,
        confirmShared: item.sharedConfirmed || undefined,
      })
      patch(item.key, { state: 'written', applied: result.applied, plan })
    } catch (error) {
      const { refusal, state } = refusalOf(error)
      patch(item.key, { state, refusal })
    }
  }

  const run = async (only?: string) => {
    setRunning(true)
    setFinished(false)
    stop.current = false
    const pending = only ? items.filter((item) => item.key === only) : items.filter((item) => item.state === 'queued' || item.state === 'refused' || item.state === 'failed')
    for (const item of pending) {
      if (stop.current) break
      // The item's state is read from this snapshot; the server is the only source of truth for
      // whether the file can be written, so nothing here pre-approves a shared file.
      await runOne({ ...item, state: 'queued' })
    }
    setRunning(false)
    setFinished(true)
    onApplied()
  }

  const retryShared = (item: Item) => {
    setItems((current) =>
      current.map((entry) => (entry.key === item.key ? { ...entry, sharedConfirmed: true, state: 'queued', refusal: undefined } : entry)),
    )
    const next = { ...item, sharedConfirmed: true, state: 'queued' as ItemState, refusal: undefined }
    setRunning(true)
    void runOne(next).finally(() => setRunning(false))
  }

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next && !running) onClose() }}>
      <SheetContent side='bottom' className='h-[85vh] w-full overflow-y-auto' data-testid='images-bulk-sheet'>
        <SheetHeader>
          <SheetTitle className='text-base'>{tt('imgx.queue.title')}</SheetTitle>
        </SheetHeader>

        <div className='grid min-w-0 gap-3 pb-6'>
          <p className='text-[11px] text-muted-foreground'>{tt('imgx.queue.subtitle')}</p>

          {capability?.canOptimise === false ? (
            <p className='rounded-md border border-status-bad/40 p-2 text-[11px] text-status-bad' data-testid='images-queue-unavailable'>
              {tt('imgx.queue.cannot', { reason: capability.reason || 'unknown' })}
            </p>
          ) : null}

          <div className='flex flex-wrap items-end gap-2'>
            <label className='grid gap-1 text-[11px]'>
              {tt('imgx.queue.format')}
              <select
                value={format}
                onChange={(event) => setFormat(event.target.value)}
                className='h-9 rounded-md border bg-background px-2 text-sm'
                disabled={running}
                data-testid='images-queue-format'
              >
                {orderedFormats.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className='grid gap-1 text-[11px]'>
              {tt('imgx.queue.quality')}
              <Input
                value={quality}
                onChange={(event) => setQuality(event.target.value.replace(/[^0-9]/g, ''))}
                className='h-9 w-16'
                inputMode='numeric'
                disabled={running}
              />
            </label>
            <label className='grid gap-1 text-[11px]'>
              {tt('imgx.queue.maxWidth')}
              <Input
                value={maxWidth}
                onChange={(event) => setMaxWidth(event.target.value.replace(/[^0-9]/g, ''))}
                className='h-9 w-24'
                inputMode='numeric'
                placeholder={tt('img.opt.maxWidthPlaceholder')}
                disabled={running}
              />
            </label>
            <Button size='sm' onClick={() => void run()} disabled={running || !total || capability?.canOptimise === false} data-testid='images-queue-start'>
              {running ? <Loader2 className='size-3 animate-spin' aria-hidden='true' /> : null}
              {tt('imgx.queue.start')}
            </Button>
            {running ? (
              <Button size='sm' variant='outline' onClick={() => { stop.current = true }}>
                {tt('imgx.queue.stop')}
              </Button>
            ) : null}
          </div>

          {/* progress: the count is finished/total, never an estimate */}
          <div className='grid gap-1'>
            <div className='flex items-center justify-between text-[11px] text-muted-foreground'>
              <span data-testid='images-queue-progress-text'>{tt('imgx.queue.progress', { done, total })}</span>
              <span data-testid='images-queue-summary'>
                {tt('imgx.queue.summary', { written, refused, failed })}
              </span>
            </div>
            <div
              className='h-1.5 w-full overflow-hidden rounded-full bg-muted'
              role='progressbar'
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              data-testid='images-queue-progress'
            >
              <div className='h-full bg-primary transition-all' style={{ width: total ? Math.round((done / total) * 100) + '%' : '0%' }} />
            </div>
          </div>

          {finished ? <p className='text-[11px] text-muted-foreground'>{tt('imgx.queue.finished')}</p> : null}

          {total === 0 ? (
            <p className='text-[11px] text-muted-foreground'>{tt('imgx.queue.empty')}</p>
          ) : (
            <ul className='grid gap-1.5' data-testid='images-queue-items'>
              {items.map((item) => {
                const otherPages = (item.plan?.references.otherPages || []).length
                const sharedRefusal = item.refusal?.code === 'ESHARED'
                return (
                  <li
                    key={item.key}
                    className='grid min-w-0 gap-1 rounded-lg border bg-card p-2 text-[11px]'
                    data-testid='images-queue-item'
                    data-src={item.src}
                    data-state={item.state}
                  >
                    <div className='flex min-w-0 flex-wrap items-center gap-2'>
                      <Badge
                        variant={
                          item.state === 'written' ? 'secondary' : item.state === 'refused' || item.state === 'failed' ? 'destructive' : 'outline'
                        }
                        className='text-[10px]'
                        data-testid='images-queue-item-state'
                      >
                        {tt(('imgx.queue.state.' + item.state) as ImageKey)}
                      </Badge>
                      <bdi dir='ltr' className='min-w-0 flex-1 truncate font-mono text-[10px]' title={item.src}>
                        {item.src}
                      </bdi>
                      {item.occurrences > 1 ? (
                        <Badge variant='outline' className='text-[10px]'>
                          {item.occurrences}×
                        </Badge>
                      ) : null}
                      {item.plan ? (
                        <span className='tabular-nums text-muted-foreground' data-testid='images-queue-item-bytes'>
                          {formatBytes(item.plan.beforeBytes, lang)} → {formatBytes(item.plan.afterBytes, lang)} ({percentText(item.plan.savedPercent, lang)})
                        </span>
                      ) : null}
                      {item.applied ? (
                        <span className='tabular-nums text-muted-foreground' data-testid='images-queue-item-backup'>
                          {formatBytes(item.applied.beforeBytes, lang)} → {formatBytes(item.applied.afterBytes, lang)} · {tt('imgx.opt.backup', { id: item.applied.backupId })}
                        </span>
                      ) : null}
                    </div>

                    {item.refusal ? (
                      <div className='grid gap-0.5 rounded border border-status-bad/40 p-1.5' data-testid='images-queue-item-reason'>
                        <p className='font-medium text-status-bad'>
                          {tt('img.opt.refused', { code: item.refusal.code })}
                        </p>
                        <p className='text-muted-foreground'>{item.refusal.message}</p>
                        {sharedRefusal && otherPages ? (
                          <ul className='text-muted-foreground'>
                            {(item.plan?.references.otherPages || []).map((page, index) => (
                              <li key={index} className='flex items-start gap-1'>
                                <Share2 className='mt-0.5 size-2.5 shrink-0' aria-hidden='true' />
                                <bdi dir='ltr' className='break-all font-mono text-[10px]'>
                                  {absolutePageUrl(page.pageUrl, baseUrl)}
                                </bdi>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {sharedRefusal ? (
                          <>
                            <p className='text-muted-foreground'>{tt('imgx.queue.sharedOffer', { n: otherPages })}</p>
                            <Button size='sm' variant='outline' className='w-fit' onClick={() => setSharedFor(item)} disabled={running} data-testid='images-queue-retry-shared'>
                              {tt('imgx.queue.retryShared')}
                            </Button>
                          </>
                        ) : (
                          <Button size='sm' variant='ghost' className='w-fit' onClick={() => void run(item.key)} disabled={running} data-testid='images-queue-retry'>
                            {tt('imgx.queue.retry')}
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}

          <div className='flex justify-end'>
            <Button size='sm' variant='ghost' onClick={onClose} disabled={running} data-testid='images-queue-close'>
              {tt('imgx.queue.close')}
            </Button>
          </div>

          {sharedFor ? (
            <Dialog open onOpenChange={(open) => { if (!open) setSharedFor(null) }}>
              <DialogContent className='sm:max-w-lg' data-testid='images-queue-shared-dialog'>
                <DialogHeader>
                  <DialogTitle className='flex items-center gap-2'>
                    <Share2 className='size-4' aria-hidden='true' />
                    {tt('imgx.shared.title')}
                  </DialogTitle>
                  <DialogDescription>
                    {tt('imgx.shared.body', { n: (sharedFor.plan?.references.otherPages || []).length })}
                  </DialogDescription>
                </DialogHeader>
                <bdi dir='ltr' className='block break-all font-mono text-[11px]'>
                  {sharedFor.src}
                </bdi>
                <ul className='grid gap-1 text-[11px]' data-testid='images-queue-shared-pages'>
                  {(sharedFor.plan?.references.otherPages || []).map((page) => (
                    <li key={page.pageUrl} className='min-w-0 rounded border bg-muted/30 px-2 py-1'>
                      <bdi dir='ltr' className='block break-all font-mono text-[10px]'>
                        {absolutePageUrl(page.pageUrl, baseUrl)}
                      </bdi>
                      <span className='text-[10px] text-muted-foreground'>{pathOf(page.pageUrl)}</span>
                    </li>
                  ))}
                </ul>
                <DialogFooter className='flex-wrap gap-2'>
                  <Button size='sm' variant='ghost' onClick={() => setSharedFor(null)} disabled={running} data-testid='images-queue-shared-cancel'>
                    {tt('imgx.shared.cancel')}
                  </Button>
                  <Button
                    size='sm'
                    onClick={() => {
                      const item = sharedFor
                      setSharedFor(null)
                      retryShared(item)
                    }}
                    disabled={running}
                    data-testid='images-queue-shared-confirm'
                  >
                    {tt('imgx.shared.confirm')}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}
