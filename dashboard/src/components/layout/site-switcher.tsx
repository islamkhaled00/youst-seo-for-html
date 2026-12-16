import { ChevronDown, Globe, RefreshCw } from 'lucide-react'
import { useI18n } from '@/i18n'
import { useSiteContext } from '@/context/site-provider'
import { SiteStatusBadge } from '@/components/status-badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { formatNumber } from '@/lib/format'

/**
 * Website selector, fed by `GET /api/admin/sites`.
 *
 * Empty, loading and failed are three different states and are shown as such: a failed inventory
 * call never renders as "no websites".
 */
export function SiteSwitcher() {
  const { lang, t } = useI18n()
  const { isMobile } = useSidebar()
  const { sites, siteId, site, setSiteId, isLoading, failure, refetch } = useSiteContext()

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size='lg'
              className='data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground'
              data-testid='site-switcher'
            >
              <div className='flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground'>
                <Globe className='size-4' />
              </div>
              <div className='grid flex-1 text-start text-sm leading-tight'>
                <span className='truncate font-semibold'>
                  {site ? site.name : isLoading ? t('shell.loading') : t('shell.noSites')}
                </span>
                <span className='truncate text-xs text-sidebar-foreground/70'>
                  {site ? (
                    <bdi dir='ltr'>{site.baseUrl || site.id}</bdi>
                  ) : failure ? (
                    `HTTP ${failure.status} · ${failure.code}`
                  ) : (
                    t('shell.selectSite')
                  )}
                </span>
              </div>
              <ChevronDown className='ms-auto size-4' />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className='w-(--radix-dropdown-menu-trigger-width) min-w-64 rounded-lg'
            align='start'
            side={isMobile ? 'bottom' : 'right'}
            sideOffset={4}
          >
            <DropdownMenuLabel className='text-xs text-muted-foreground'>
              {t('shell.selectSite')}
            </DropdownMenuLabel>
            {failure ? (
              <div className='px-2 py-2 text-sm'>
                <p className='text-status-bad'>{t('shell.error')}</p>
                <p className='mt-1 text-xs text-muted-foreground'>
                  {failure.status ? `HTTP ${failure.status} · ` : ''}
                  {failure.code}
                </p>
                <button
                  type='button'
                  onClick={refetch}
                  className='mt-2 inline-flex items-center gap-1 text-xs underline'
                >
                  <RefreshCw className='size-3' /> {t('shell.retry')}
                </button>
              </div>
            ) : sites.length === 0 ? (
              <div className='px-2 py-3 text-sm text-muted-foreground'>
                <p className='font-medium text-foreground'>{t('shell.noSites')}</p>
                <p className='mt-1 text-xs'>{t('shell.noSitesBody')}</p>
              </div>
            ) : (
              sites.map((row) => (
                <DropdownMenuItem
                  key={row.id}
                  onClick={() => setSiteId(row.id)}
                  className='gap-2 p-2'
                  data-testid={'site-option-' + row.id}
                >
                  <span className='grid flex-1 gap-0.5'>
                    <span className='truncate text-sm'>{row.name}</span>
                    <span className='truncate text-xs text-muted-foreground'>
                      <bdi dir='ltr'>{row.baseUrl || row.id}</bdi>
                    </span>
                  </span>
                  <span className='ms-auto text-xs text-muted-foreground'>
                    {formatNumber(row.pages.total, lang)}
                  </span>
                  <SiteStatusBadge status={row.status} className='text-xs' />
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <div className='px-2 py-1 text-[11px] text-muted-foreground'>
              GET /api/admin/sites · {formatNumber(sites.length, lang)} /{' '}
              {formatNumber(sites.filter((s) => s.id === siteId).length, lang)} {t('common.of')}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
