import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export type Crumb = {
  label: string
  to?: string
  params?: Record<string, string>
  search?: Record<string, string>
}

/**
 * Breadcrumbs. Mixed-direction identifiers (ids, URLs) arrive as <bdi> children from the caller,
 * so a Latin path inside an RTL page keeps its own direction.
 */
export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  return (
    <nav aria-label='breadcrumb' className={cn('flex min-w-0 items-center gap-1.5 text-sm', className)}>
      <ol className='flex min-w-0 flex-wrap items-center gap-1.5'>
        {items.map((crumb, index) => {
          const last = index === items.length - 1
          return (
            <li key={index} className='flex min-w-0 items-center gap-1.5'>
              {index > 0 && (
                <ChevronRight className='size-3.5 shrink-0 text-muted-foreground/60 rtl:rotate-180' aria-hidden='true' />
              )}
              {crumb.to && !last ? (
                <Link
                  to={crumb.to}
                  params={crumb.params}
                  search={crumb.search}
                  className='max-w-52 truncate text-muted-foreground transition-colors hover:text-foreground'
                >
                  {crumb.label}
                </Link>
              ) : (
                <span
                  aria-current={last ? 'page' : undefined}
                  className={cn('max-w-60 truncate', last ? 'font-medium text-foreground' : 'text-muted-foreground')}
                >
                  {crumb.label}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
