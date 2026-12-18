import type { ReactNode } from 'react'
import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react'
import { useI18n } from '@/i18n'
import { toApiFailure, type ApiFailure } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/** A loading state that says what it is waiting for, not a blank card. */
export function LoadingPanel({ rows = 3, label }: { rows?: number; label?: string }) {
  const { t } = useI18n()
  return (
    <div className='grid gap-2' role='status' aria-live='polite'>
      <p className='text-sm text-muted-foreground'>{label || t('shell.loading')}</p>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className='h-10 w-full' />
      ))}
    </div>
  )
}

/**
 * An error state that shows the server's own code and request id. A failure is never dressed up
 * as an empty list — "no data" and "could not ask" are different answers.
 */
export function ErrorPanel({
  error,
  onRetry,
  title,
}: {
  error: unknown
  onRetry?: () => void
  title?: string
}) {
  const { t } = useI18n()
  const failure: ApiFailure = isFailure(error) ? error : toApiFailure(error)
  return (
    <Card className='border-status-bad/40'>
      <CardContent className='flex flex-col gap-3 py-6'>
        <div className='flex items-center gap-2 text-status-bad'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <span className='font-medium'>{title || t('shell.error')}</span>
        </div>
        <p className='text-sm text-muted-foreground'>
          {failure.status ? `HTTP ${failure.status} · ${failure.code}` : failure.code}
          {failure.message ? ' — ' + failure.message : ''}
        </p>
        {failure.requestId ? (
          <p className='text-xs text-muted-foreground'>
            {t('common.id')}: <bdi dir='ltr'>{failure.requestId}</bdi>
          </p>
        ) : null}
        {onRetry ? (
          <div>
            <Button variant='outline' size='sm' onClick={onRetry}>
              <RefreshCw className='size-4' />
              {t('shell.retry')}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function EmptyPanel({
  title,
  body,
  action,
}: {
  title: string
  body?: string
  action?: ReactNode
}) {
  return (
    <Card>
      <CardContent className='flex flex-col items-center gap-2 py-10 text-center'>
        <Inbox className='size-6 text-muted-foreground' aria-hidden='true' />
        <p className='font-medium'>{title}</p>
        {body ? <p className='max-w-md text-sm text-muted-foreground'>{body}</p> : null}
        {action ? <div className='mt-2'>{action}</div> : null}
      </CardContent>
    </Card>
  )
}

export function InlineLoading() {
  return <Loader2 className='size-4 animate-spin text-muted-foreground' aria-hidden='true' />
}

function isFailure(value: unknown): value is ApiFailure {
  return !!value && typeof value === 'object' && 'code' in value && 'status' in value
}
