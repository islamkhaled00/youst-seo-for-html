import { cn } from '@/lib/utils'

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('mb-5 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className='min-w-0'>
        <h1 className='truncate text-xl font-semibold tracking-tight sm:text-2xl'>{title}</h1>
        {description ? (
          <p className='mt-1 max-w-3xl text-sm text-muted-foreground'>{description}</p>
        ) : null}
      </div>
      {actions ? <div className='flex shrink-0 items-center gap-2'>{actions}</div> : null}
    </div>
  )
}

export function StatCard({
  label,
  value,
  hint,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
}) {
  return (
    <div className='rounded-xl border bg-card p-4 shadow-xs'>
      <p className='text-xs font-medium text-muted-foreground'>{label}</p>
      <p className='mt-1 text-2xl font-semibold tabular-nums'>{value}</p>
      {hint ? <p className='mt-1 text-[11px] text-muted-foreground'>{hint}</p> : null}
    </div>
  )
}
