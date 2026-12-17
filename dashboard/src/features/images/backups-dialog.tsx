/**
 * Backups dialog — the other half of "optimisation is reversible".
 *
 * Every apply wrote a verified copy of the original bytes under the data directory; this lists what
 * the server holds and restores one. Restoring asks for a second confirmation in place (the button
 * becomes the confirmation), because it overwrites the optimised file on disk.
 */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useI18n } from '@/i18n'
import { toApiFailure } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDateTime } from '@/lib/format'
import { fetchBackups, restoreImage } from './api'
import { useImageT } from './messages'
import { formatBytes } from './format'

export function BackupsDialog({
  siteId, open, onOpenChange, onRestored,
}: {
  siteId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onRestored: () => void
}) {
  const { lang } = useI18n()
  const tt = useImageT()
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['images-backups', siteId],
    queryFn: () => fetchBackups(siteId),
    enabled: open && !!siteId,
    staleTime: 0,
    refetchOnWindowFocus: false,
  })

  const restore = async (id: string) => {
    setBusyId(id)
    setMessage(null)
    try {
      const result = await restoreImage(siteId, id)
      setMessage(tt('img.back.restored', { src: result.restored.src, bytes: formatBytes(result.restored.bytes, lang) }))
      setConfirmId(null)
      onRestored()
      await query.refetch()
    } catch (error) {
      const failure = toApiFailure(error)
      setMessage(failure.code + ': ' + failure.message)
    } finally {
      setBusyId(null)
    }
  }

  const rows = query.data?.rows ?? []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{tt('img.back.title')}</DialogTitle>
          <DialogDescription>{tt('img.back.subtitle')}</DialogDescription>
        </DialogHeader>

        {query.isLoading ? (
          <p className='text-xs text-muted-foreground'>{tt('img.opt.previewing')}</p>
        ) : query.error ? (
          <p className='text-xs text-status-bad'>{toApiFailure(query.error).code + ': ' + toApiFailure(query.error).message}</p>
        ) : rows.length === 0 ? (
          <p className='text-xs text-muted-foreground'>{tt('img.back.empty')}</p>
        ) : (
          <div className='overflow-x-auto rounded-lg border'>
            <table className='w-full min-w-[520px] text-xs'>
              <thead className='bg-muted/40 text-muted-foreground'>
                <tr>
                  <th className='px-2 py-1.5 text-start font-medium'>{tt('img.back.col.src')}</th>
                  <th className='px-2 py-1.5 text-start font-medium'>{tt('img.back.col.created')}</th>
                  <th className='px-2 py-1.5 text-end font-medium'>{tt('img.back.col.bytes')}</th>
                  <th className='px-2 py-1.5 text-end font-medium' />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className='border-t align-top'>
                    <td className='max-w-56 px-2 py-1.5'>
                      <bdi dir='ltr' className='block truncate font-mono text-[11px]' title={row.src}>
                        {row.src}
                      </bdi>
                      <span className='flex flex-wrap gap-1 pt-0.5'>
                        <Badge variant='outline' className='text-[10px]'>
                          <bdi dir='ltr'>{row.format.from} → {row.format.to}</bdi>
                        </Badge>
                        {row.restoredAt ? (
                          <Badge variant='outline' className='text-[10px] text-muted-foreground'>
                            {tt('img.back.already', { when: formatDateTime(row.restoredAt, lang) })}
                          </Badge>
                        ) : null}
                      </span>
                    </td>
                    <td className='px-2 py-1.5 text-[11px] text-muted-foreground'>{formatDateTime(row.createdAt, lang)}</td>
                    <td className='px-2 py-1.5 text-end tabular-nums'>
                      {formatBytes(row.beforeBytes, lang)}
                      <span className='block text-[10px] text-muted-foreground'>→ {formatBytes(row.afterBytes, lang)}</span>
                    </td>
                    <td className='px-2 py-1.5 text-end'>
                      {confirmId === row.id ? (
                        <span className='flex justify-end gap-1'>
                          <Button size='sm' variant='destructive' disabled={busyId === row.id} onClick={() => void restore(row.id)}>
                            {tt('img.back.confirm')}
                          </Button>
                          <Button size='sm' variant='ghost' onClick={() => setConfirmId(null)}>
                            {tt('img.opt.close')}
                          </Button>
                        </span>
                      ) : (
                        <Button size='sm' variant='outline' onClick={() => setConfirmId(row.id)} data-testid='images-backup-restore'>
                          {tt('img.back.restore')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {message ? <p className='text-[11px] text-muted-foreground'>{message}</p> : null}

        <DialogFooter>
          <Button variant='ghost' size='sm' onClick={() => onOpenChange(false)}>
            {tt('img.back.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
