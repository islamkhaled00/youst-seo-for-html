import { useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { FileText, Loader2, Search } from 'lucide-react'
import { useI18n } from '@/i18n'
import { usePageSearch } from '@/context/page-search-provider'
import { useSiteContext } from '@/context/site-provider'
import { usePages } from '@/hooks/use-api'
import { toApiFailure } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { pathOf } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'

export function SearchButton() {
  const { t } = useI18n()
  const { setOpen } = usePageSearch()
  return (
    <Button
      variant='outline'
      onClick={() => setOpen(true)}
      className='group relative h-8 w-full flex-1 justify-start rounded-md bg-muted/40 text-sm font-normal text-muted-foreground shadow-none hover:bg-accent sm:w-44 md:flex-none lg:w-64'
      aria-keyshortcuts='Meta+K Control+K'
      data-testid='page-search-button'
    >
      <Search className='absolute inset-s-1.5 top-1/2 size-4 -translate-y-1/2' aria-hidden='true' />
      <span className='ms-4 truncate'>{t('shell.searchPages')}</span>
      <kbd className='pointer-events-none absolute inset-e-[0.3rem] top-[0.3rem] hidden h-5 items-center rounded border bg-muted px-1.5 font-mono text-[10px] font-medium select-none sm:flex'>
        ⌘K
      </kbd>
    </Button>
  )
}

export function PageSearchPalette() {
  const { open, setOpen } = usePageSearch()
  const { lang, t } = useI18n()
  const { siteId } = useSiteContext()
  const navigate = useNavigate()
  const pages = usePages(siteId)
  const [query, setQuery] = useState('')

  const rows = pages.data?.rows || []
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows.slice(0, 50)
    return rows
      .filter((r) => {
        const haystack = [r.title || '', r.url || '', r.id].join(' ').toLowerCase()
        return haystack.includes(q)
      })
      .slice(0, 50)
  }, [rows, query])

  const failure = pages.error ? toApiFailure(pages.error) : null

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
      title={t('shell.searchPages')}
      description={t('shell.searchHint')}
      shouldFilter={false}
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={t('shell.searchPages')}
      />
      <CommandList>
        {pages.isLoading ? (
          <div className='flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground'>
            <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            {t('shell.loading')}
          </div>
        ) : failure ? (
          <div className='px-3 py-6 text-sm'>
            <p className='font-medium text-status-bad'>{t('shell.pagesFailed')}</p>
            <p className='mt-1 text-muted-foreground'>
              {failure.status ? `HTTP ${failure.status} · ` : ''}
              {failure.code}
            </p>
            <Button variant='outline' size='sm' className='mt-3' onClick={() => void pages.refetch()}>
              {t('shell.retry')}
            </Button>
          </div>
        ) : (
          <>
            <CommandEmpty>{t('shell.noPages')}</CommandEmpty>
            <CommandGroup
              heading={
                rows.length
                  ? t('pages.filtered', {
                      n: formatNumber(filtered.length, lang),
                      total: formatNumber(rows.length, lang),
                    })
                  : undefined
              }
            >
              {filtered.map((row) => (
                <CommandItem
                  key={row.id}
                  value={row.id}
                  onSelect={() => {
                    setOpen(false)
                    setQuery('')
                    void navigate({
                      to: '/pages/$pageId',
                      params: { pageId: row.id },
                      search: { site: siteId || undefined },
                    })
                  }}
                  className='flex items-start gap-2'
                  data-testid='page-search-result'
                >
                  <FileText className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
                  <span className='grid min-w-0 gap-0.5'>
                    <span className='truncate text-sm'>{row.title || t('page.title')}</span>
                    <span className='truncate text-xs text-muted-foreground'>
                      <bdi dir='ltr'>{pathOf(row.url) || row.id}</bdi>
                    </span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  )
}
