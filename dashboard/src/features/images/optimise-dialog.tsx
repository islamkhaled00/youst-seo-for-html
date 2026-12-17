/**
 * Optimise dialog — measure, then write.
 *
 * The dialog never guesses a number: `POST /api/v1/images/optimise` encodes the file on the server
 * and returns the real before/after bytes, so the table below is a measurement. Writing is a second
 * request that carries `confirm: true`, and the server refuses without it, refuses a file other
 * pages reference unless `confirmShared` is set, and refuses a result that is not smaller.
 *
 * A conversion writes a NEW file: the HTML still points at the old one, and the dialog says so
 * instead of implying a change to the markup nobody made.
 */
import { useMemo, useState } from 'react'
import { toApiFailure } from '@/lib/api'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  applyOptimisation,
  previewOptimisation,
  type ApplyResponse,
  type ImageRow,
  type OptimisePlan,
  type Refusal,
} from './api'
import { useImageT } from './messages'
import { formatBytes, percentText } from './format'

type RowState = {
  key: string
  src: string
  pageUrl: string
  status: 'idle' | 'measuring' | 'measured' | 'refused' | 'applied' | 'error'
  plan?: OptimisePlan
  refusal?: Refusal
  applied?: ApplyResponse['applied']
}

const FORMATS = ['webp', 'avif', 'jpeg', 'png'] as const

function refusalOf(error: unknown): Refusal {
  const response = (error as { response?: { data?: { refused?: Refusal } } })?.response
  if (response?.data?.refused) return response.data.refused
  const failure = toApiFailure(error)
  return { code: failure.code, message: failure.message, detail: null }
}

export function OptimiseDialog({
  siteId, rows, open, onOpenChange, onApplied,
}: {
  siteId: string
  rows: ImageRow[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onApplied: () => void
}) {
  const { lang } = useI18n()
  const tt = useImageT()
  const [format, setFormat] = useState<string>('webp')
  const [quality, setQuality] = useState('80')
  const [maxWidth, setMaxWidth] = useState('')
  const [confirmShared, setConfirmShared] = useState(false)
  const [busy, setBusy] = useState(false)

  // The dialog is mounted per selection (the parent keys it), so the initial state is derived once
  // from the rows it was opened for — no effect, no cascading render.
  const initial = useMemo<RowState[]>(
    () => rows.map((row) => ({ key: row.key, src: row.src, pageUrl: row.pageUrl, status: 'idle' })),
    [rows],
  )
  const [states, setStates] = useState<RowState[]>(initial)

  const measured = states.filter((state) => state.status === 'measured' && state.plan)
  const shared = measured.flatMap((state) => state.plan?.references.otherPages || [])
  const appliedCount = states.filter((state) => state.status === 'applied').length

  const runPreview = async () => {
    setBusy(true)
    setStates(initial.map((state) => ({ ...state, status: 'measuring' })))
    const next: RowState[] = []
    for (const row of rows) {
      try {
        const result = await previewOptimisation(siteId, {
          src: row.src,
          format,
          quality: Number(quality) || undefined,
          maxWidth: maxWidth ? Number(maxWidth) : undefined,
        })
        next.push({ key: row.key, src: row.src, pageUrl: row.pageUrl, status: 'measured', plan: result.plan })
      } catch (error) {
        const refusal = refusalOf(error)
        next.push({ key: row.key, src: row.src, pageUrl: row.pageUrl, status: 'refused', refusal })
      }
      setStates([...next, ...initial.slice(next.length)])
    }
    setBusy(false)
  }

  const runApply = async () => {
    setBusy(true)
    const next: RowState[] = []
    for (const state of states) {
      if (state.status !== 'measured' || !state.plan) {
        next.push(state)
        continue
      }
      try {
        const result = await applyOptimisation(siteId, {
          src: state.src,
          format,
          quality: Number(quality) || undefined,
          maxWidth: maxWidth ? Number(maxWidth) : undefined,
          confirm: true,
          confirmShared: confirmShared || undefined,
        })
        next.push({ ...state, status: 'applied', applied: result.applied })
      } catch (error) {
        next.push({ ...state, status: 'refused', refusal: refusalOf(error) })
      }
      setStates([...next, ...states.slice(next.length)])
    }
    setBusy(false)
    onApplied()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>
            {rows.length === 1 ? tt('img.opt.title') : tt('img.opt.bulkTitle', { n: rows.length })}
          </DialogTitle>
          <DialogDescription>
            {rows.length === 1 ? tt('img.opt.subtitle') : tt('img.opt.bulkSubtitle')}
          </DialogDescription>
        </DialogHeader>

        <div className='flex flex-wrap items-end gap-2'>
          <label className='grid gap-1 text-xs'>
            {tt('img.opt.format')}
            <select
              value={format}
              onChange={(event) => setFormat(event.target.value)}
              className='h-9 rounded-md border bg-background px-2 text-sm'
              disabled={busy}
            >
              {FORMATS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className='grid gap-1 text-xs'>
            {tt('img.opt.quality')}
            <Input
              value={quality}
              onChange={(event) => setQuality(event.target.value.replace(/[^0-9]/g, ''))}
              inputMode='numeric'
              className='h-9 w-20'
              disabled={busy}
            />
          </label>
          <label className='grid gap-1 text-xs'>
            {tt('img.opt.maxWidth')}
            <Input
              value={maxWidth}
              onChange={(event) => setMaxWidth(event.target.value.replace(/[^0-9]/g, ''))}
              placeholder={tt('img.opt.maxWidthPlaceholder')}
              inputMode='numeric'
              className='h-9 w-28'
              disabled={busy}
            />
          </label>
          <Button size='sm' variant='outline' onClick={() => void runPreview()} disabled={busy} data-testid='images-opt-preview'>
            {busy ? tt('img.opt.previewing') : tt('img.opt.preview')}
          </Button>
        </div>

        <div className='overflow-x-auto rounded-lg border'>
          <table className='w-full min-w-[560px] text-xs'>
            <thead className='bg-muted/40 text-muted-foreground'>
              <tr>
                <th className='px-2 py-1.5 text-start font-medium'>{tt('img.col.image')}</th>
                <th className='px-2 py-1.5 text-end font-medium'>{tt('img.opt.before')}</th>
                <th className='px-2 py-1.5 text-end font-medium'>{tt('img.opt.after')}</th>
                <th className='px-2 py-1.5 text-end font-medium'>{tt('img.opt.saved')}</th>
                <th className='px-2 py-1.5 text-start font-medium'>{tt('img.col.state')}</th>
              </tr>
            </thead>
            <tbody>
              {states.map((state) => (
                <tr key={state.key} className='border-t align-top'>
                  <td className='max-w-64 px-2 py-1.5'>
                    <bdi dir='ltr' className='block truncate font-mono text-[11px]' title={state.src}>
                      {state.src}
                    </bdi>
                    <bdi dir='ltr' className='block truncate text-[10px] text-muted-foreground'>
                      {state.pageUrl}
                    </bdi>
                  </td>
                  <td className='px-2 py-1.5 text-end tabular-nums'>
                    {state.plan ? formatBytes(state.plan.beforeBytes, lang) : state.applied ? formatBytes(state.applied.beforeBytes, lang) : '—'}
                  </td>
                  <td className='px-2 py-1.5 text-end tabular-nums'>
                    {state.plan ? formatBytes(state.plan.afterBytes, lang) : state.applied ? formatBytes(state.applied.afterBytes, lang) : '—'}
                  </td>
                  <td className='px-2 py-1.5 text-end tabular-nums'>
                    {state.plan ? percentText(state.plan.savedPercent, lang) : state.applied ? percentText(state.applied.savedPercent, lang) : '—'}
                  </td>
                  <td className='px-2 py-1.5'>
                    <StatusCell state={state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {measured.some((state) => state.plan && state.plan.htmlUpdateRequired) ? (
          <p className='rounded-md border border-dashed p-2 text-[11px] text-muted-foreground'>{tt('img.opt.convertNote')}</p>
        ) : null}

        {shared.length ? (
          <div className='rounded-md border border-status-warning/60 p-2 text-[11px]'>
            <p className='text-status-warning'>{tt('img.opt.shared', { n: shared.length })}</p>
            <ul className='mt-1 grid gap-0.5 text-muted-foreground'>
              {shared.slice(0, 6).map((page, index) => (
                <li key={page.pageUrl + index}>
                  <bdi dir='ltr'>{page.pageUrl}</bdi>
                </li>
              ))}
            </ul>
            <label className='mt-2 flex items-center gap-2'>
              <input type='checkbox' checked={confirmShared} onChange={(event) => setConfirmShared(event.target.checked)} />
              {tt('img.opt.sharedConfirm')}
            </label>
          </div>
        ) : null}

        {measured.length === 0 && !busy ? (
          <p className='text-[11px] text-muted-foreground'>{tt('img.opt.nothingWritten')}</p>
        ) : null}

        <DialogFooter className='gap-2 sm:justify-between'>
          <span className='text-[11px] text-muted-foreground'>
            {rows.length === 1 && appliedCount ? tt('img.opt.done', {
              before: formatBytes(states.find((s) => s.applied)?.applied?.beforeBytes ?? 0, lang),
              after: formatBytes(states.find((s) => s.applied)?.applied?.afterBytes ?? 0, lang),
              percent: states.find((s) => s.applied)?.applied?.savedPercent ?? 0,
              backup: states.find((s) => s.applied)?.applied?.backupId ?? '—',
            }) : null}
          </span>
          <div className='flex gap-2'>
            <Button variant='ghost' size='sm' onClick={() => onOpenChange(false)} disabled={busy}>
              {tt('img.opt.close')}
            </Button>
            <Button
              size='sm'
              onClick={() => void runApply()}
              disabled={busy || measured.length === 0 || (shared.length > 0 && !confirmShared)}
              data-testid='images-opt-apply'
            >
              {rows.length === 1 ? tt('img.opt.confirm') : tt('img.opt.applyAll', { n: measured.length })}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StatusCell({ state }: { state: RowState }) {
  const tt = useImageT()
  if (state.status === 'idle') return <span className='text-muted-foreground'>{tt('img.opt.pending')}</span>
  if (state.status === 'measuring') return <span className='text-muted-foreground'>{tt('img.opt.previewing')}</span>
  if (state.status === 'applied') {
    return (
      <span className='grid gap-0.5'>
        <Badge variant='secondary' className='w-fit text-[10px]'>
          {tt('img.opt.measured')}
        </Badge>
        <span className='text-[10px] text-muted-foreground'>
          <bdi dir='ltr'>{state.applied?.backupId}</bdi>
        </span>
      </span>
    )
  }
  if (state.status === 'refused') {
    return (
      <span className='grid gap-0.5'>
        <Badge variant='destructive' className='w-fit text-[10px]'>
          {tt('img.opt.failed')}
        </Badge>
        <span className='text-[10px] text-muted-foreground'>
          <bdi dir='ltr'>{state.refusal?.code}</bdi>
          {state.refusal?.code === 'ENOGAIN' ? ' · ' + tt('img.opt.noGain') : null}
        </span>
      </span>
    )
  }
  return (
    <span className='grid gap-0.5'>
      <Badge variant='outline' className='w-fit text-[10px]'>
        {tt('img.opt.measured')}
      </Badge>
      <span className='text-[10px] text-muted-foreground'>
        <bdi dir='ltr'>{state.plan?.target}</bdi>
      </span>
    </span>
  )
}
