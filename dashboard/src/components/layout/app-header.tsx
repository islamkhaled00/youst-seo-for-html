import { Link, useLocation } from '@tanstack/react-router'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { useBreadcrumbTail } from '@/context/breadcrumb-store'
import { useSiteContext } from '@/context/site-provider'
import { useI18n } from '@/i18n'
import { navSections } from '@/lib/nav'
import { Breadcrumbs, type Crumb } from '@/components/breadcrumbs'
import { BrandEmblem } from '@/components/brand-mark'
import { SearchButton } from '@/components/layout/page-search'
import { LangSwitch } from '@/components/lang-switch'
import { ThemeSwitch } from '@/components/theme-switch'

/**
 * The shell header: the brand mark, the section breadcrumb, page search, language and theme.
 *
 * The mark is here, not only in the sidebar, because the sidebar is not always painted: below `md`
 * it lives in a closed sheet, and the owner can collapse it to icons. In both states an internal
 * route opened directly (or reloaded) showed no logo at all — the only brand artwork in the shell
 * was inside the sidebar header. The header is rendered by the authenticated layout for every
 * route, so this mark cannot depend on a cookie, a breakpoint or a lazy chunk.
 *
 * The wordmark stays text beside the emblem: a downscale of the full lockup into a 28px slot is
 * illegible, and the aside/sidebar already explains what the product is. On a phone the emblem is
 * the only mark, so it is announced (not `aria-hidden`) with the approved attribution.
 */
export function AppHeader() {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const { site } = useSiteContext()
  const tail = useBreadcrumbTail()

  const section = navSections.find((s) => {
    if (!s.to) return false
    return s.to === '/' ? pathname === '/' : pathname.startsWith(s.to)
  })

  const items: Crumb[] = [{ label: t('app.name'), to: '/' }]
  if (section && section.to !== '/') {
    items.push({ label: t(section.labelKey), to: section.to })
  } else if (section) {
    items.push({ label: t(section.labelKey) })
  }
  if (site && section?.id !== 'about') {
    items.push({ label: site.name })
  }
  items.push(...tail)

  return (
    <header className='sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:gap-3 sm:px-4'>
      <SidebarTrigger variant='outline' className='max-md:scale-110' aria-label={t('shell.toggleSidebar')} />
      <Link
        to='/'
        aria-label={t('brand.attribution')}
        data-testid='shell-brand'
        className='flex shrink-0 items-center gap-2 rounded-md py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring'
      >
        <BrandEmblem size={28} decorative={false} />
        <span className='hidden text-sm font-semibold tracking-tight sm:inline'>RankMadar</span>
      </Link>
      <Separator orientation='vertical' className='h-6' />
      <div className='min-w-0 flex-1'>
        <Breadcrumbs items={items} />
      </div>
      <div className='flex items-center gap-1 sm:gap-2'>
        <SearchButton />
        <LangSwitch />
        <ThemeSwitch />
      </div>
    </header>
  )
}
