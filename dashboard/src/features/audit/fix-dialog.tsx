/**
 * «معاينة الإصلاح» — the preview dialog for one finding.
 *
 * It shows, without decoration, what would change (`from → to`), the route that would write it, the
 * exact JSON body, the honest caveat of that write, and — when this build has no route for the
 * field — the reason instead of a button. The only write it can perform is the one the audit has a
 * route for (`robots` on the page record), and it happens only after this dialog is opened and its
 * confirm button is pressed.
 */
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ExternalLink, PencilLine } from 'lucide-react'
import { toApiFailure } from '@/lib/api'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { writePageRobots } from './actions'
import type { FixPreview } from './fixes'
import { useAuditT } from './messages'

export function FixDialog({
  preview,
  siteId,
  pageId,
  version,
  onClose,
  onApplied,
}: {
  preview: FixPreview | null
  siteId: string | null
  pageId: string
  version: number | null
  onClose: () => void
  onApplied: () => void
}) {
  const tt = useAuditT()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const writable = Boolean(preview?.route && preview.change && preview.kind === 'directive' && siteId)

  const apply = async () => {
    if (!preview || !siteId) return
    setBusy(true)
    setResult(null)
    try {
      const written = await writePageRobots(siteId, pageId, 'index,follow', version)
      setResult({
        ok: true,
        text: tt('audit.fix.written', {
          robots: String(written.record.robots ?? ''),
          version: written.record.version,
        }),
      })
      onApplied()
    } catch (error) {
      const failure = toApiFailure(error)
      setResult({ ok: false, text: tt('audit.fix.writeFailed', { code: failure.code, message: failure.message }) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) { setResult(null); onClose() } }}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl' data-testid='audit-fix-dialog'>
        <DialogHeader>
          <DialogTitle>{tt('audit.fix.title')}</DialogTitle>
          <DialogDescription>{tt('audit.fix.subtitle')}</DialogDescription>
        </DialogHeader>

        {preview ? (
          <div className='grid gap-3 text-[11px]'>
            <section className='grid gap-1'>
              <p className='text-xs font-semibold'>{tt('audit.finding.what')}</p>
              <p className='text-muted-foreground' data-testid='audit-fix-discovered'>
                {preview.discovered}
              </p>
            </section>

            <section className='grid gap-1'>
              <p className='text-xs font-semibold'>{tt('audit.finding.where')}</p>
              <p className='break-words text-muted-foreground' data-testid='audit-fix-where'>
                <bdi dir='ltr'>{preview.where}</bdi>
              </p>
            </section>

            {preview.change ? (
              <section className='grid gap-1'>
                <p className='text-xs font-semibold'>{tt('audit.fix.change')}</p>
                <p className='font-mono text-[11px]' data-testid='audit-fix-change'>
                  <bdi dir='ltr'>
                    {preview.change.field}: “{preview.change.from}” → “{preview.change.to}”
                  </bdi>
                </p>
              </section>
            ) : null}

            {preview.route ? (
              <section className='grid gap-1'>
                <p className='text-xs font-semibold'>{tt('audit.fix.route')}</p>
                <p className='font-mono text-[11px]' data-testid='audit-fix-route'>
                  <bdi dir='ltr'>{preview.route}</bdi>
                </p>
                <p className='text-xs font-semibold'>{tt('audit.fix.payload')}</p>
                <pre
                  dir='ltr'
                  className='overflow-x-auto rounded bg-muted/50 p-2 font-mono text-[10px]'
                  data-testid='audit-fix-payload'
                >
                  {JSON.stringify(preview.payload, null, 1)}
                </pre>
              </section>
            ) : null}

            {preview.unavailable ? (
              <section className='grid gap-1 rounded-md border border-dashed p-2'>
                <p className='font-medium text-status-warning' data-testid='audit-fix-unavailable'>
                  {tt('audit.fix.unavailable')}
                </p>
                <p className='text-muted-foreground'>{preview.unavailable}</p>
              </section>
            ) : null}

            {preview.caveat ? (
              <section className='grid gap-1 rounded-md border border-status-warning/50 p-2'>
                <p className='font-medium text-status-warning'>{tt('audit.fix.caveat')}</p>
                <p className='text-muted-foreground' data-testid='audit-fix-caveat'>
                  {preview.caveat}
                </p>
              </section>
            ) : null}

            {!preview.route && !preview.unavailable ? (
              <p className='text-muted-foreground'>{tt('audit.fix.nothingSent')}</p>
            ) : null}

            {result ? (
              <p
                className={result.ok ? 'text-status-good' : 'text-status-bad'}
                data-testid='audit-fix-result'
                data-ok={result.ok ? '1' : '0'}
              >
                {result.text}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className='flex-wrap gap-2'>
          {siteId ? (
            <Button size='sm' variant='outline' asChild>
              <Link
                to='/studio/$siteId/$pageId'
                params={{ siteId, pageId }}
                data-testid='audit-fix-open'
              >
                <ExternalLink className='size-3' aria-hidden='true' />
                {tt('audit.action.open')}
              </Link>
            </Button>
          ) : null}
          {writable ? (
            <Button size='sm' onClick={() => void apply()} disabled={busy} data-testid='audit-fix-apply'>
              <PencilLine className='size-3' aria-hidden='true' />
              {busy ? tt('audit.action.applying') : tt('audit.action.apply')}
            </Button>
          ) : null}
          <Button size='sm' variant='ghost' onClick={onClose} data-testid='audit-fix-close'>
            {tt('audit.action.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
