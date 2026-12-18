/**
 * Publish: preview the target, then show exactly what the server returned.
 *
 * Contract §1 is the whole design here. The dialog names the file and the region that will be sent
 * (so nothing is hidden behind a button), the result panel renders `written`, `region` and `backup`
 * verbatim, and a build without the route says so instead of simulating success.
 */
import { AlertTriangle, CheckCircle2, CloudUpload, Info } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toApiFailure } from '@/lib/api'
import { useStudioT } from './messages'
import type { PublishCapability, PublishResponse, PublishTarget } from './api'

export type PublishState =
  | { state: 'idle' }
  | { state: 'publishing' }
  | { state: 'done'; result: PublishResponse }
  | { state: 'error'; failure: { code: string; status: number; message: string } }

export function PublishDialog({
  open,
  onOpenChange,
  target,
  derived,
  ifMatch,
  capability,
  publishState,
  onPublish,
  dirty,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: PublishTarget
  derived: boolean
  ifMatch: string
  capability: PublishCapability | null
  publishState: PublishState
  onPublish: () => void
  dirty: boolean
}) {
  const tt = useStudioT()
  const unavailable = capability?.state === 'unavailable'
  const busy = publishState.state === 'publishing'
  const result = publishState.state === 'done' ? publishState.result : null
  const failure = publishState.state === 'error' ? publishState.failure : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-xl' data-testid='studio-publish-dialog'>
        <DialogHeader>
          <DialogTitle>{tt('st.publish.title')}</DialogTitle>
          <DialogDescription>{tt('st.publish.body')}</DialogDescription>
        </DialogHeader>

        {unavailable ? (
          <div className='flex items-start gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 p-3' data-testid='studio-publish-unavailable'>
            <Info className='mt-0.5 size-4 shrink-0 text-status-warning' aria-hidden='true' />
            <div>
              <p className='text-sm font-medium'>{tt('st.publish.unavailable')}</p>
              <p className='mt-1 text-[11px] text-muted-foreground'>{tt('st.publish.unavailableHint')}</p>
            </div>
          </div>
        ) : null}

        <dl className='grid gap-1.5 rounded-lg border p-3 text-xs'>
          <div className='flex items-center justify-between gap-2'>
            <dt className='text-muted-foreground'>{tt('st.publish.file')}</dt>
            <dd className='min-w-0 truncate font-mono'>
              <bdi dir='ltr'>{target.file}</bdi>
              {derived ? (
                <Badge variant='outline' className='ms-1 text-[9px] font-normal'>
                  derived
                </Badge>
              ) : null}
            </dd>
          </div>
          <div className='flex items-center justify-between gap-2'>
            <dt className='text-muted-foreground'>{tt('st.publish.region')}</dt>
            <dd className='font-mono'>
              <bdi dir='ltr'>{target.region}</bdi>
            </dd>
          </div>
          <div className='flex items-center justify-between gap-2'>
            <dt className='text-muted-foreground'>{tt('st.publish.ifMatch')}</dt>
            <dd className='font-mono'>
              <bdi dir='ltr'>{ifMatch || '—'}</bdi>
            </dd>
          </div>
        </dl>

        {dirty ? <p className='text-[11px] text-status-warning'>{tt('st.publish.dirtyHint')}</p> : null}
        <p className='text-[10px] leading-tight text-muted-foreground'>{tt('st.publish.note')}</p>

        {result ? <PublishResultView result={result} /> : null}

        {failure ? (
          <div className='rounded-lg border border-status-bad/40 bg-status-bad/10 p-3 text-xs' data-testid='studio-publish-error'>
            <p className='flex items-center gap-1.5 font-medium text-status-bad'>
              <AlertTriangle className='size-4' aria-hidden='true' />
              {tt('st.error.publish')}
            </p>
            <p className='mt-1 text-muted-foreground'>
              {failure.status ? 'HTTP ' + failure.status + ' · ' : ''}
              <bdi dir='ltr'>{failure.code}</bdi>
              {failure.message ? ' — ' + failure.message : ''}
            </p>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant='outline' size='sm' onClick={() => onOpenChange(false)}>
            {tt('st.publish.cancel')}
          </Button>
          <Button size='sm' onClick={onPublish} disabled={unavailable || busy} data-testid='studio-publish-confirm'>
            <CloudUpload className='size-4' />
            {busy ? tt('st.save.saving') : tt('st.publish.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PublishResultView({ result }: { result: PublishResponse }) {
  const tt = useStudioT()
  const written = result.written === true
  return (
    <div
      className={
        'rounded-lg border p-3 text-xs ' +
        (written ? 'border-status-good/40 bg-status-good/10' : 'border-status-warning/40 bg-status-warning/10')
      }
      data-testid='studio-publish-result'
      data-written={written ? 'true' : 'false'}
    >
      <p className='flex items-center gap-1.5 font-medium'>
        {written ? (
          <CheckCircle2 className='size-4 text-status-good' aria-hidden='true' />
        ) : (
          <AlertTriangle className='size-4 text-status-warning' aria-hidden='true' />
        )}
        {tt('st.publish.written')}: <bdi dir='ltr'>{String(result.written)}</bdi>
      </p>
      <dl className='mt-2 grid gap-1'>
        <Row label={tt('st.publish.regionResult')} value={result.region} />
        <Row label={tt('st.publish.backup')} value={result.backup} />
        <Row label={tt('st.publish.revision')} value={result.revision} />
        {typeof result.bytesBefore === 'number' || typeof result.bytesAfter === 'number' ? (
          <Row
            label='bytes'
            value={tt('st.publish.bytes', { before: String(result.bytesBefore ?? '—'), after: String(result.bytesAfter ?? '—') })}
          />
        ) : null}
        {typeof result.unchangedOutsideRegion === 'boolean' ? (
          <Row label={tt('st.publish.unchanged')} value={String(result.unchangedOutsideRegion)} />
        ) : null}
      </dl>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string | undefined }) {
  return (
    <div className='flex items-baseline justify-between gap-2'>
      <dt className='text-muted-foreground'>{label}</dt>
      <dd className='min-w-0 break-all text-end font-mono text-[11px]'>
        <bdi dir='ltr'>{value === undefined || value === '' ? '—' : value}</bdi>
      </dd>
    </div>
  )
}

/** The failure shape the adapter produces from an axios error, normalised once. */
export function publishFailure(error: unknown) {
  const failure = toApiFailure(error)
  return { code: failure.code, status: failure.status, message: failure.message }
}
