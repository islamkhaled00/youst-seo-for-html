import { useLocation } from '@tanstack/react-router'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { useBreadcrumbTail } from '@/context/breadcrumb-store'
import { useSiteContext } from '@/context/site-provider'
import { useI18n } from '@/i18n'
import { navSections } from '@/lib/nav'
import { Breadcrumbs, type Crumb } from '@/components/breadcrumbs'
import { SearchButton } from '@/components/layout/page-search'
import { LangSwitch } from '@/components/lang-switch'
import { ThemeSwitch } from '@/components/theme-switch'

/**
 * The shell header: section breadcrumb, page search, language and theme.
 *
 * The trail is derived from the current path (section registry) plus the current website and,
 * for a detail screen, the crumb that screen registered — never from a hardcoded title map.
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
