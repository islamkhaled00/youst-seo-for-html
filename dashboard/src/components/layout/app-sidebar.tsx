import { useLayout } from '@/context/layout-provider'
import { useI18n } from '@/i18n'
import { navGroups, sectionsByGroup } from '@/lib/nav'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from '@/components/ui/sidebar'
import { BrandLabel } from '@/components/brand-mark'
import { NavGroup } from './nav-group'
import { NavUser } from './nav-user'
import { SiteSwitcher } from './site-switcher'

export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const { t } = useI18n()

  return (
    <Sidebar collapsible={collapsible} variant={variant} data-testid='app-sidebar'>
      <SidebarHeader className='gap-2'>
        <div className='flex items-center gap-2 px-1 py-1'>
          <div className='grid size-8 shrink-0 place-items-center rounded-lg bg-sidebar-primary text-[13px] font-bold text-sidebar-primary-foreground'>
            R
          </div>
          <BrandLabel subtitle={t('app.descriptor')} className='group-data-[collapsible=icon]:hidden' />
        </div>
        <SiteSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {navGroups.map((group) => {
          const items = sectionsByGroup(group.id)
          if (!items.length) return null
          return <NavGroup key={group.id} title={t(group.labelKey)} items={items} />
        })}
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
        <p className='px-2 pb-1 text-[10px] leading-tight text-sidebar-foreground/50 group-data-[collapsible=icon]:hidden'>
          {t('app.footer')}
        </p>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
